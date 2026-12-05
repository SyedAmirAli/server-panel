import { Module } from "@nestjs/common";
import { AuthModule } from "@/auth/auth.module";
import { StorageModule } from "@/modules/storage/storage.module";
import { ScheduledTasksController } from "@/modules/scheduled-tasks/scheduled-tasks.controller";
import { ScheduledTasksService } from "@/modules/scheduled-tasks/scheduled-tasks.service";
import { TaskRunnerService } from "@/modules/scheduled-tasks/task-runner.service";
import { TaskSchedulerService } from "@/modules/scheduled-tasks/task-scheduler.service";

@Module({
    imports: [AuthModule, StorageModule], // AdminGuard; S3ClientService for bucket cleanups
    controllers: [ScheduledTasksController],
    providers: [ScheduledTasksService, TaskRunnerService, TaskSchedulerService],
})
export class ScheduledTasksModule {}
