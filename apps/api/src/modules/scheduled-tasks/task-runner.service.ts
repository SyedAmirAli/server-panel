import { BadRequestException, Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, type ScheduledTaskRun } from "@prisma/client";
import type { CleanupPreview } from "@appszone/shared";
import { PrismaService } from "@/prisma/prisma.service";
import { decryptSecret } from "@/common/crypto";
import { S3ClientService } from "@/modules/storage/s3-client.service";
import { findLockingPrefix } from "@/modules/storage/storage-path.util";
import type { TaskWithBucket } from "@/modules/scheduled-tasks/scheduled-tasks.service";

/** Response bodies above this are cut off before they are stored. */
const MAX_BODY_CHARS = 64 * 1024;
/** Runs kept per task; older ones are pruned after every run. */
const RUNS_KEPT = 200;
/** Safety caps for one bucket cleanup run. */
const MAX_SCAN = 500_000;
const MAX_DELETE = 100_000;
/** Deleted keys listed in a run's log (the count is always exact). */
const LOGGED_KEYS = 200;

export type RunTrigger = "schedule" | "manual";

interface CleanupMatch {
    key: string;
    size: number;
    lastModified: Date | null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/** Hide all but the last 4 characters of a secret, for logs. */
function redact(value: string): string {
    return value.length <= 4 ? "••••" : `••••${value.slice(-4)}`;
}

/** Executes scheduled tasks and records each run (request, response/outcome, timing). */
@Injectable()
export class TaskRunnerService implements OnModuleInit {
    private readonly logger = new Logger(TaskRunnerService.name);
    /** Task ids with a run in flight — a task never overlaps itself. */
    private readonly running = new Set<string>();

    constructor(
        private readonly prisma: PrismaService,
        private readonly config: ConfigService,
        private readonly s3: S3ClientService
    ) {}

    /** Runs left "running" by a crash or restart can never finish: close them out. */
    async onModuleInit(): Promise<void> {
        try {
            const res = await this.prisma.scheduledTaskRun.updateMany({
                where: { status: "running" },
                data: { status: "error", error: "Interrupted: the server restarted while this run was in progress", finishedAt: new Date() },
            });
            if (res.count) this.logger.warn(`Marked ${res.count} interrupted run(s) as failed`);
        } catch (err) {
            // Most likely the migration has not been applied yet; do not keep the API from booting.
            this.logger.error(`Could not reset interrupted runs (run \`yarn migrate:deploy\`?): ${(err as Error).message}`);
        }
    }

    isRunning(taskId: string): boolean {
        return this.running.has(taskId);
    }

    /**
     * Start a run: the run row is created up front and returned along with a promise
     * for the finished row, so callers can either wait or answer right away.
     */
    async start(task: TaskWithBucket, trigger: RunTrigger): Promise<{ run: ScheduledTaskRun; done: Promise<ScheduledTaskRun> }> {
        if (this.running.has(task.id)) throw new BadRequestException("This task is already running");
        this.running.add(task.id);
        let run: ScheduledTaskRun;
        try {
            run = await this.prisma.scheduledTaskRun.create({ data: { taskId: task.id, trigger, status: "running" } });
        } catch (err) {
            this.running.delete(task.id);
            throw err;
        }
        const done = this.execute(task, run).finally(() => this.running.delete(task.id));
        return { run, done };
    }

    private async execute(task: TaskWithBucket, run: ScheduledTaskRun): Promise<ScheduledTaskRun> {
        const started = Date.now();
        let patch: Prisma.ScheduledTaskRunUpdateInput;
        try {
            patch = task.type === "http" ? await this.runHttp(task) : await this.runCleanup(task);
        } catch (err) {
            patch = { status: "error", error: (err as Error).message };
        }
        const finishedAt = new Date();
        const saved = await this.prisma.scheduledTaskRun.update({
            where: { id: run.id },
            data: { ...patch, finishedAt, durationMs: finishedAt.getTime() - started },
        });
        await this.prisma.scheduledTask
            .update({ where: { id: task.id }, data: { lastRunAt: run.startedAt, lastStatus: saved.status } })
            .catch(() => undefined); // the task may have been deleted mid-run
        await this.prune(task.id);
        this.logger.log(`Task "${task.name}" (${task.type}) → ${saved.status} in ${saved.durationMs}ms`);
        return saved;
    }

    private async prune(taskId: string): Promise<void> {
        const cutoff = await this.prisma.scheduledTaskRun.findFirst({
            where: { taskId },
            orderBy: { startedAt: "desc" },
            skip: RUNS_KEPT,
            select: { startedAt: true },
        });
        if (cutoff) {
            await this.prisma.scheduledTaskRun.deleteMany({ where: { taskId, startedAt: { lte: cutoff.startedAt }, status: { not: "running" } } });
        }
    }

    /* ── HTTP ─────────────────────────────────────────────── */

    private async runHttp(task: TaskWithBucket): Promise<Prisma.ScheduledTaskRunUpdateInput> {
        const method = task.method ?? "GET";
        const url = new URL(task.url ?? "");
        for (const [k, v] of Object.entries((task.query as Record<string, unknown>) ?? {})) {
            url.searchParams.set(k, String(v));
        }

        const headers: Record<string, string> = { ...((task.headers as Record<string, string>) ?? {}) };
        const logHeaders: Record<string, string> = { ...headers };
        if (task.authType !== "none" && task.authValueEnc) {
            const secret = decryptSecret(task.authValueEnc, this.config.get<string>("ENCRYPTION_KEY") ?? "");
            if (task.authType === "bearer") {
                headers.Authorization = `Bearer ${secret}`;
                logHeaders.Authorization = `Bearer ${redact(secret)}`;
            } else {
                const name = task.authHeaderName || "X-API-Key";
                headers[name] = secret;
                logHeaders[name] = redact(secret);
            }
        }

        const hasBody = method !== "GET" && method !== "HEAD" && task.body !== null && task.body !== undefined;
        if (hasBody && !Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) {
            headers["Content-Type"] = "application/json";
            logHeaders["Content-Type"] = "application/json";
        }
        if (!Object.keys(headers).some((h) => h.toLowerCase() === "user-agent")) {
            headers["User-Agent"] = "AppsZone-Scheduler/1.0";
        }

        const request = {
            method,
            url: url.toString(),
            headers: logHeaders,
            body: hasBody ? task.body : undefined,
        } as Prisma.InputJsonValue;

        let res: Response;
        try {
            res = await fetch(url, {
                method,
                headers,
                body: hasBody ? JSON.stringify(task.body) : undefined,
                redirect: "follow",
                signal: AbortSignal.timeout(task.timeoutMs),
            });
        } catch (err) {
            const e = err as Error & { cause?: { code?: string; message?: string } };
            const reason =
                e.name === "TimeoutError"
                    ? `Timed out after ${task.timeoutMs} ms`
                    : `${e.message}${e.cause?.code ? ` (${e.cause.code})` : e.cause?.message ? ` (${e.cause.message})` : ""}`;
            return { status: "error", request, error: reason };
        }

        const text = method === "HEAD" ? "" : await res.text().catch(() => "");
        const truncated = text.length > MAX_BODY_CHARS;
        const kept = truncated ? text.slice(0, MAX_BODY_CHARS) : text;
        let body: unknown = kept;
        if (!truncated && (res.headers.get("content-type") ?? "").includes("json")) {
            try {
                body = JSON.parse(kept);
            } catch {
                /* keep as text */
            }
        }

        return {
            status: res.ok ? "success" : "error",
            httpStatus: res.status,
            request,
            response: {
                statusText: res.statusText,
                headers: Object.fromEntries(res.headers.entries()),
                body,
                bodyTruncated: truncated,
                size: text.length,
            } as Prisma.InputJsonValue,
            error: res.ok ? null : `HTTP ${res.status} ${res.statusText}`.trim(),
        };
    }

    /* ── Bucket cleanup ───────────────────────────────────── */

    /** Find files under the task's folder last modified before the cut-off. */
    private async findExpired(task: TaskWithBucket, maxMatches: number) {
        const bucket = task.bucket;
        if (!bucket) throw new Error("The bucket for this task no longer exists");
        if (!bucket.isActive) throw new Error(`Bucket "${bucket.name}" is disabled`);

        const cutoff = new Date(Date.now() - (task.olderThanDays ?? 0) * MS_PER_DAY);
        const listPrefix = task.prefix ? `${task.prefix}/` : "";
        const locked = (bucket.lockedPrefixes as string[]) ?? [];

        const matches: CleanupMatch[] = [];
        let scanned = 0;
        let skippedLocked = 0;
        let token: string | undefined;
        do {
            const page = await this.s3.listObjects(bucket, {
                prefix: listPrefix || undefined,
                delimiter: task.recursive ? undefined : "/",
                continuationToken: token,
                maxKeys: 1000,
            });
            for (const o of page.objects) {
                if (!o.Key || o.Key.endsWith("/")) continue; // folder placeholders are left alone
                scanned++;
                if (!o.LastModified || o.LastModified >= cutoff) continue;
                if (findLockingPrefix(o.Key, locked)) {
                    skippedLocked++;
                    continue;
                }
                matches.push({ key: o.Key, size: o.Size ?? 0, lastModified: o.LastModified });
            }
            token = page.nextToken ?? undefined;
        } while (token && scanned < MAX_SCAN && matches.length < maxMatches);

        return { bucket, cutoff, scanned, skippedLocked, matches: matches.slice(0, maxMatches), capped: !!token };
    }

    /** Dry run: what a cleanup would delete right now. */
    async previewCleanup(task: TaskWithBucket): Promise<CleanupPreview> {
        const { scanned, skippedLocked, matches } = await this.findExpired(task, MAX_DELETE);
        return {
            scanned,
            matched: matches.length,
            matchedBytes: matches.reduce((n, m) => n + m.size, 0),
            skippedLocked,
            sample: matches.slice(0, 50).map((m) => ({ key: m.key, size: m.size, lastModified: m.lastModified?.toISOString() ?? null })),
        };
    }

    private async runCleanup(task: TaskWithBucket): Promise<Prisma.ScheduledTaskRunUpdateInput> {
        const { bucket, cutoff, scanned, skippedLocked, matches, capped } = await this.findExpired(task, MAX_DELETE);
        const keys = matches.map((m) => m.key);
        await this.s3.deleteObjects(bucket, keys);
        for (let i = 0; i < keys.length; i += 1000) {
            await this.prisma.storageObject.deleteMany({ where: { bucketId: bucket.id, key: { in: keys.slice(i, i + 1000) } } });
        }
        return {
            status: "success",
            request: {
                bucket: bucket.publicId,
                bucketName: bucket.name,
                folder: task.prefix || "(whole bucket)",
                olderThanDays: task.olderThanDays,
                recursive: task.recursive,
                cutoff: cutoff.toISOString(),
            },
            response: {
                scanned,
                deleted: keys.length,
                deletedBytes: matches.reduce((n, m) => n + m.size, 0),
                skippedLocked,
                moreRemaining: capped,
                keys: keys.slice(0, LOGGED_KEYS),
                keysTruncated: keys.length > LOGGED_KEYS,
            },
        };
    }
}
