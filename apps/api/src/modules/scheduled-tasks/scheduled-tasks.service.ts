import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Prisma, type Bucket, type ScheduledTask, type ScheduledTaskRun } from "@prisma/client";
import type {
    HttpMethod,
    ScheduledTaskRunStatus,
    ScheduledTaskRunView,
    ScheduledTaskType,
    ScheduledTaskView,
    ScheduleType,
    TaskAuthType,
} from "@appszone/shared";
import { PrismaService } from "@/prisma/prisma.service";
import PrismaQueryBuilder, { BasicQueryParams } from "@/common/prisma-query-builder.service";
import { encryptSecret } from "@/common/crypto";
import { normalizePrefix } from "@/modules/storage/storage-path.util";
import { CreateScheduledTaskDto } from "@/modules/scheduled-tasks/dto/create-scheduled-task.dto";
import { UpdateScheduledTaskDto } from "@/modules/scheduled-tasks/dto/update-scheduled-task.dto";
import { previewSchedule } from "@/modules/scheduled-tasks/schedule.util";

export type TaskWithBucket = ScheduledTask & { bucket: Bucket | null };

const isPlainObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** CRUD + validation for scheduled tasks. Scheduling itself lives in TaskSchedulerService. */
@Injectable()
export class ScheduledTasksService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly config: ConfigService
    ) {}

    private get encryptionKey(): string {
        return this.config.get<string>("ENCRYPTION_KEY") ?? "";
    }

    /** Paginated tasks with their buckets attached (views are built by the controller, which knows next run times). */
    async list(params: BasicQueryParams & { type?: string }) {
        const { page, limit, order, orderBy, search, baseUrl, pageName } = PrismaQueryBuilder.parseParams(params);
        const builder = PrismaQueryBuilder.create<ScheduledTask>(this.prisma, "scheduledTask")
            .search(search, ["name", "url", "prefix"])
            .orderBy(orderBy, order);
        if (params.type) builder.where("type", "=", params.type);
        const result = await builder.paginate({ page, limit, baseUrl, pageName });
        return { ...result, data: await this.withBuckets(result.data as ScheduledTask[]) };
    }

    /** Attach each row's bucket (the query builder cannot include relations). */
    async withBuckets(rows: ScheduledTask[]): Promise<TaskWithBucket[]> {
        const bucketIds = [...new Set(rows.map((r) => r.bucketId).filter(Boolean))] as string[];
        const buckets = bucketIds.length ? await this.prisma.bucket.findMany({ where: { id: { in: bucketIds } } }) : [];
        const byId = new Map(buckets.map((b) => [b.id, b]));
        return rows.map((r) => ({ ...r, bucket: r.bucketId ? byId.get(r.bucketId) ?? null : null }));
    }

    async getEntity(id: string): Promise<TaskWithBucket> {
        const task = await this.prisma.scheduledTask.findUnique({ where: { id }, include: { bucket: true } });
        if (!task) throw new NotFoundException("Scheduled task not found");
        return task;
    }

    async findActive(): Promise<TaskWithBucket[]> {
        return this.prisma.scheduledTask.findMany({ where: { isActive: true }, include: { bucket: true } });
    }

    async create(dto: CreateScheduledTaskDto): Promise<TaskWithBucket> {
        const data = await this.buildData(dto, null);
        return this.prisma.scheduledTask.create({
            data: data as Prisma.ScheduledTaskUncheckedCreateInput,
            include: { bucket: true },
        });
    }

    async update(id: string, dto: UpdateScheduledTaskDto): Promise<TaskWithBucket> {
        const current = await this.getEntity(id);
        const data = await this.buildData(dto, current);
        return this.prisma.scheduledTask.update({ where: { id }, data, include: { bucket: true } });
    }

    async setActive(id: string, isActive: boolean): Promise<TaskWithBucket> {
        const current = await this.getEntity(id);
        if (isActive && current.scheduleType === "once") {
            const check = previewSchedule({ scheduleType: "once", runAt: current.runAt });
            if (!check.valid) throw new BadRequestException(`Cannot activate: ${check.error} — pick a new time first`);
        }
        return this.prisma.scheduledTask.update({ where: { id }, data: { isActive }, include: { bucket: true } });
    }

    async remove(id: string): Promise<TaskWithBucket> {
        const task = await this.getEntity(id);
        await this.prisma.scheduledTask.delete({ where: { id } });
        return task;
    }

    async listRuns(taskId: string, params: BasicQueryParams) {
        await this.getEntity(taskId);
        const { page, limit, baseUrl, pageName } = PrismaQueryBuilder.parseParams(params);
        const result = await PrismaQueryBuilder.create<ScheduledTaskRun>(this.prisma, "scheduledTaskRun")
            .where("taskId", "=", taskId)
            .orderBy("startedAt", "desc")
            .paginate({ page, limit, baseUrl, pageName });
        return { ...result, data: (result.data as ScheduledTaskRun[]).map((r) => this.toRunView(r)) };
    }

    async clearRuns(taskId: string): Promise<{ deleted: number }> {
        await this.getEntity(taskId);
        const res = await this.prisma.scheduledTaskRun.deleteMany({ where: { taskId, status: { not: "running" } } });
        return { deleted: res.count };
    }

    /**
     * Merge a create/update payload over the current row and validate the result as a
     * whole, so a partial update can never leave a task in an unrunnable state.
     */
    private async buildData(dto: UpdateScheduledTaskDto, current: TaskWithBucket | null): Promise<Prisma.ScheduledTaskUncheckedUpdateInput> {
        const pick = <K extends keyof UpdateScheduledTaskDto, V>(key: K, fallback: V) =>
            (dto[key] !== undefined ? dto[key] : fallback) as NonNullable<UpdateScheduledTaskDto[K]> | V;

        const type = pick("type", current?.type ?? null) as ScheduledTaskType | null;
        if (!type) throw new BadRequestException("type is required");
        const name = String(pick("name", current?.name ?? "")).trim();
        if (!name) throw new BadRequestException("name is required");

        const scheduleType = pick("scheduleType", current?.scheduleType ?? "cron") as ScheduleType;
        const cronExpression = scheduleType === "cron" ? String(pick("cronExpression", current?.cronExpression ?? "")).trim() : null;
        const runAtRaw = scheduleType === "once" ? pick("runAt", current?.runAt?.toISOString() ?? null) : null;
        const timezone = String(pick("timezone", current?.timezone ?? "UTC")) || "UTC";
        const isActive = pick("isActive", current?.isActive ?? true) as boolean;

        // A once-task that already fired keeps its (past) runAt while inactive; only
        // insist on a future time when it is going to be scheduled.
        const schedule = previewSchedule({ scheduleType, cronExpression, runAt: runAtRaw, timezone });
        if (!schedule.valid && (isActive || scheduleType === "cron")) {
            throw new BadRequestException(schedule.error ?? "Invalid schedule");
        }

        const data: Prisma.ScheduledTaskUncheckedUpdateInput = {
            name,
            description: dto.description !== undefined ? dto.description.trim() || null : undefined,
            type,
            isActive,
            scheduleType,
            cronExpression,
            runAt: runAtRaw ? new Date(runAtRaw as string) : null,
            timezone,
        };

        if (type === "http") {
            const method = pick("method", current?.method ?? "GET") as HttpMethod;
            const url = String(pick("url", current?.url ?? "")).trim();
            this.assertHttpUrl(url);
            const headers = pick("headers", current?.headers ?? null);
            const query = pick("query", current?.query ?? null);
            if (headers !== null) this.assertStringMap(headers, "headers", false);
            if (query !== null) this.assertStringMap(query, "query", true);

            const authType = pick("authType", current?.authType ?? "none") as TaskAuthType;
            let authValueEnc: string | null | undefined = undefined; // undefined = keep
            if (authType === "none") authValueEnc = null;
            else if (dto.authValue !== undefined) authValueEnc = dto.authValue ? encryptSecret(dto.authValue, this.encryptionKey) : null;
            const willHaveAuth = authValueEnc !== undefined ? !!authValueEnc : !!current?.authValueEnc;
            if (authType !== "none" && !willHaveAuth) {
                throw new BadRequestException(authType === "bearer" ? "Enter the bearer token" : "Enter the API key");
            }

            Object.assign(data, {
                method,
                url,
                headers: headers === null ? Prisma.DbNull : (headers as Prisma.InputJsonValue),
                query: query === null ? Prisma.DbNull : (query as Prisma.InputJsonValue),
                body:
                    dto.body !== undefined
                        ? dto.body === null
                            ? Prisma.DbNull
                            : (dto.body as Prisma.InputJsonValue)
                        : undefined,
                authType,
                authHeaderName: authType === "api_key" ? String(pick("authHeaderName", current?.authHeaderName ?? "")).trim() || "X-API-Key" : null,
                authValueEnc,
                timeoutMs: pick("timeoutMs", current?.timeoutMs ?? 30000),
                bucketId: null,
                prefix: null,
                olderThanDays: null,
            });
        } else {
            let bucketId = current?.bucketId ?? null;
            if (dto.bucketId !== undefined) {
                const bucket = await this.prisma.bucket.findUnique({ where: { publicId: dto.bucketId } });
                if (!bucket) throw new BadRequestException("Bucket not found");
                bucketId = bucket.id;
            }
            if (!bucketId) throw new BadRequestException("Pick a bucket");
            const olderThanDays = pick("olderThanDays", current?.olderThanDays ?? null);
            if (olderThanDays === null || olderThanDays === undefined) throw new BadRequestException("Set how many days old a file must be");
            Object.assign(data, {
                bucketId,
                prefix: normalizePrefix(String(pick("prefix", current?.prefix ?? ""))),
                olderThanDays,
                recursive: pick("recursive", current?.recursive ?? true),
                method: null,
                url: null,
                headers: Prisma.DbNull,
                query: Prisma.DbNull,
                body: Prisma.DbNull,
                authType: "none",
                authHeaderName: null,
                authValueEnc: null,
            });
        }
        return data;
    }

    private assertHttpUrl(url: string): void {
        let parsed: URL;
        try {
            parsed = new URL(url);
        } catch {
            throw new BadRequestException("Enter a full URL, e.g. https://example.com/api");
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            throw new BadRequestException("Only http:// and https:// URLs are supported");
        }
    }

    private assertStringMap(value: unknown, field: string, allowPrimitives: boolean): void {
        if (!isPlainObject(value)) throw new BadRequestException(`${field} must be a JSON object`);
        for (const [k, v] of Object.entries(value)) {
            const ok = typeof v === "string" || (allowPrimitives && (typeof v === "number" || typeof v === "boolean"));
            if (!ok) {
                throw new BadRequestException(
                    `${field}.${k} must be ${allowPrimitives ? "a string, number or boolean" : "a string"}`
                );
            }
        }
    }

    toView(t: TaskWithBucket, nextRunAt: string | null): ScheduledTaskView {
        return {
            id: t.id,
            name: t.name,
            description: t.description,
            type: t.type as ScheduledTaskType,
            isActive: t.isActive,
            scheduleType: t.scheduleType as ScheduleType,
            cronExpression: t.cronExpression,
            runAt: t.runAt?.toISOString() ?? null,
            timezone: t.timezone,
            method: (t.method as HttpMethod) ?? null,
            url: t.url,
            headers: (t.headers as Record<string, string>) ?? null,
            query: (t.query as Record<string, string | number | boolean>) ?? null,
            body: t.body ?? null,
            authType: t.authType as TaskAuthType,
            authHeaderName: t.authHeaderName,
            hasAuthValue: !!t.authValueEnc,
            timeoutMs: t.timeoutMs,
            bucketId: t.bucket?.publicId ?? null,
            bucketName: t.bucket?.name ?? null,
            prefix: t.prefix,
            olderThanDays: t.olderThanDays,
            recursive: t.recursive,
            nextRunAt,
            lastRunAt: t.lastRunAt?.toISOString() ?? null,
            lastStatus: (t.lastStatus as ScheduledTaskRunStatus) ?? null,
            createdAt: t.createdAt.toISOString(),
            updatedAt: t.updatedAt.toISOString(),
        };
    }

    toRunView(r: ScheduledTaskRun): ScheduledTaskRunView {
        return {
            id: r.id,
            taskId: r.taskId,
            trigger: r.trigger as ScheduledTaskRunView["trigger"],
            status: r.status as ScheduledTaskRunStatus,
            startedAt: r.startedAt.toISOString(),
            finishedAt: r.finishedAt?.toISOString() ?? null,
            durationMs: r.durationMs,
            httpStatus: r.httpStatus,
            request: r.request ?? null,
            response: r.response ?? null,
            error: r.error,
        };
    }
}
