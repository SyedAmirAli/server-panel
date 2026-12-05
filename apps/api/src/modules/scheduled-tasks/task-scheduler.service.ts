import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { CronJob } from "cron";
import { PrismaService } from "@/prisma/prisma.service";
import { ScheduledTasksService, type TaskWithBucket } from "@/modules/scheduled-tasks/scheduled-tasks.service";
import { TaskRunnerService } from "@/modules/scheduled-tasks/task-runner.service";

/**
 * Keeps one in-memory CronJob per active task. Tasks are re-registered whenever they
 * change, so edits apply immediately — no restart. On boot every active task is loaded.
 */
@Injectable()
export class TaskSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
    private readonly logger = new Logger(TaskSchedulerService.name);
    private readonly jobs = new Map<string, CronJob>();

    constructor(
        private readonly prisma: PrismaService,
        private readonly tasks: ScheduledTasksService,
        private readonly runner: TaskRunnerService
    ) {}

    async onApplicationBootstrap(): Promise<void> {
        try {
            const active = await this.tasks.findActive();
            for (const task of active) this.register(task);
            this.logger.log(`Scheduled ${this.jobs.size} of ${active.length} active task(s)`);
        } catch (err) {
            // Most likely the migration has not been applied yet; do not keep the API from booting.
            this.logger.error(`Could not load scheduled tasks (run \`yarn migrate:deploy\`?): ${(err as Error).message}`);
        }
    }

    onModuleDestroy(): void {
        for (const job of this.jobs.values()) job.stop();
        this.jobs.clear();
    }

    /** Bring one task's job in line with its current row (call after create/update/toggle). */
    sync(task: TaskWithBucket): void {
        this.unregister(task.id);
        if (task.isActive) this.register(task);
    }

    unregister(taskId: string): void {
        this.jobs.get(taskId)?.stop();
        this.jobs.delete(taskId);
    }

    nextRun(taskId: string): string | null {
        const job = this.jobs.get(taskId);
        if (!job) return null;
        try {
            return job.nextDate().toJSDate().toISOString();
        } catch {
            return null; // a fired once-job has no next date
        }
    }

    private register(task: TaskWithBucket): void {
        try {
            let job: CronJob;
            if (task.scheduleType === "once") {
                if (!task.runAt || task.runAt.getTime() <= Date.now()) {
                    this.logger.warn(`Task "${task.name}" is a one-off whose time has passed — not scheduled`);
                    return;
                }
                job = new CronJob(task.runAt, () => void this.fire(task.id, true), null, true);
            } else {
                job = new CronJob(task.cronExpression ?? "", () => void this.fire(task.id, false), null, true, task.timezone || "UTC");
            }
            this.jobs.set(task.id, job);
        } catch (err) {
            // One bad row must not stop the others from being scheduled.
            this.logger.error(`Could not schedule task "${task.name}": ${(err as Error).message}`);
        }
    }

    private async fire(taskId: string, once: boolean): Promise<void> {
        if (once) {
            this.unregister(taskId);
            // A one-off is done after it fires; switch it off so it is not rescheduled on boot.
            await this.prisma.scheduledTask.update({ where: { id: taskId }, data: { isActive: false } }).catch(() => undefined);
        }
        if (this.runner.isRunning(taskId)) {
            this.logger.warn(`Skipping task ${taskId}: the previous run is still in progress`);
            return;
        }
        try {
            const task = await this.tasks.getEntity(taskId);
            const { done } = await this.runner.start(task, "schedule");
            await done;
        } catch (err) {
            this.logger.error(`Scheduled run of task ${taskId} failed to start: ${(err as Error).message}`);
        }
    }
}
