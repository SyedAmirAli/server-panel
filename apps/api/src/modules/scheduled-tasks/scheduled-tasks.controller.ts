import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiParam, ApiQuery, ApiTags } from "@nestjs/swagger";
import { AdminGuard } from "@/auth/admin.guard";
import { ApiResponse } from "@/common/api-response";
import HelperClass from "@/common/HelperClass";
import { BasicQueryParams } from "@/common/prisma-query-builder.service";
import { ToggleActiveClassDto } from "@/common/toggle-active-class.dto";
import { CreateScheduledTaskDto } from "@/modules/scheduled-tasks/dto/create-scheduled-task.dto";
import { UpdateScheduledTaskDto } from "@/modules/scheduled-tasks/dto/update-scheduled-task.dto";
import { PreviewScheduleDto } from "@/modules/scheduled-tasks/dto/preview-schedule.dto";
import { ScheduledTasksService, type TaskWithBucket } from "@/modules/scheduled-tasks/scheduled-tasks.service";
import { TaskSchedulerService } from "@/modules/scheduled-tasks/task-scheduler.service";
import { TaskRunnerService } from "@/modules/scheduled-tasks/task-runner.service";
import { previewSchedule } from "@/modules/scheduled-tasks/schedule.util";

/** How long "Run now" waits for a result before answering with a queued run. */
const RUN_NOW_WAIT_MS = 25_000;

@ApiTags("Scheduled Tasks")
@ApiBearerAuth("admin")
@Controller("admin/scheduled-tasks")
@UseGuards(AdminGuard)
export class ScheduledTasksController {
    constructor(
        private readonly tasks: ScheduledTasksService,
        private readonly scheduler: TaskSchedulerService,
        private readonly runner: TaskRunnerService
    ) {}

    private view(task: TaskWithBucket) {
        return this.tasks.toView(task, this.scheduler.nextRun(task.id));
    }

    @Get()
    @HelperClass.paginatedQueryDocs()
    @ApiQuery({ name: "type", required: false, enum: ["http", "bucket_cleanup"] })
    @ApiOperation({ summary: "List scheduled tasks (paginated)" })
    async list(@Query() params: BasicQueryParams, @Query("type") type?: string) {
        const result = await this.tasks.list({ ...params, type });
        return { ...result, data: result.data.map((t) => this.view(t)) };
    }

    @Post("preview-schedule")
    @ApiOperation({ summary: "Validate a schedule and list its next run times (changes nothing)" })
    previewSchedule(@Body() dto: PreviewScheduleDto) {
        const preview = previewSchedule(dto, 5);
        return preview.valid ? ApiResponse.success(preview, "Schedule is valid") : ApiResponse.warning(preview, preview.error ?? "Invalid schedule");
    }

    @Get(":id")
    @ApiParam({ name: "id" })
    @ApiOperation({ summary: "Get a scheduled task" })
    async findOne(@Param("id") id: string) {
        return this.view(await this.tasks.getEntity(id));
    }

    @Post()
    @ApiOperation({ summary: "Create a scheduled task (http call or bucket cleanup)" })
    async create(@Body() dto: CreateScheduledTaskDto) {
        const task = await this.tasks.create(dto);
        this.scheduler.sync(task);
        return ApiResponse.success(this.view(task), "Scheduled task created");
    }

    @Put(":id")
    @ApiParam({ name: "id" })
    @ApiOperation({ summary: "Update a scheduled task" })
    async update(@Param("id") id: string, @Body() dto: UpdateScheduledTaskDto) {
        const task = await this.tasks.update(id, dto);
        this.scheduler.sync(task);
        return ApiResponse.success(this.view(task), "Scheduled task updated");
    }

    @Patch(":id/toggle-active")
    @ApiParam({ name: "id" })
    @ApiOperation({ summary: "Enable or disable a scheduled task (omit isActive to flip)" })
    async toggle(@Param("id") id: string, @Body() dto: ToggleActiveClassDto) {
        const current = await this.tasks.getEntity(id);
        const task = await this.tasks.setActive(id, dto?.isActive ?? !current.isActive);
        this.scheduler.sync(task);
        return ApiResponse.success(this.view(task), task.isActive ? "Task enabled" : "Task disabled");
    }

    @Delete(":id")
    @ApiParam({ name: "id" })
    @ApiOperation({ summary: "Delete a scheduled task and its run history" })
    async remove(@Param("id") id: string) {
        this.scheduler.unregister(id);
        const task = await this.tasks.remove(id);
        return ApiResponse.success(this.tasks.toView(task, null), "Scheduled task deleted");
    }

    @Post(":id/run")
    @ApiParam({ name: "id" })
    @ApiOperation({ summary: "Run a task now (waits up to 25s for the result, then returns it as queued)" })
    async runNow(@Param("id") id: string) {
        const task = await this.tasks.getEntity(id);
        const { run, done } = await this.runner.start(task, "manual");
        const finished = await Promise.race([done, new Promise<null>((r) => setTimeout(() => r(null), RUN_NOW_WAIT_MS))]);
        if (!finished) return ApiResponse.queued(this.tasks.toRunView(run), "Still running — check the run log for the result");
        const view = this.tasks.toRunView(finished);
        return finished.status === "success"
            ? ApiResponse.success(view, "Run succeeded")
            : ApiResponse.warning(view, `Run failed: ${finished.error ?? "unknown error"}`);
    }

    @Post(":id/preview-cleanup")
    @ApiParam({ name: "id" })
    @ApiOperation({ summary: "Dry run of a bucket cleanup: lists what would be deleted now (deletes nothing)" })
    async previewCleanup(@Param("id") id: string) {
        const task = await this.tasks.getEntity(id);
        if (task.type !== "bucket_cleanup") return ApiResponse.warning(null, "Only bucket cleanup tasks can be previewed");
        const preview = await this.runner.previewCleanup(task);
        return ApiResponse.success(preview, `${preview.matched} file(s) would be deleted`);
    }

    @Get(":id/runs")
    @HelperClass.paginatedQueryDocs()
    @ApiParam({ name: "id" })
    @ApiOperation({ summary: "Run history of a task, newest first" })
    listRuns(@Param("id") id: string, @Query() params: BasicQueryParams) {
        return this.tasks.listRuns(id, params);
    }

    @Delete(":id/runs")
    @ApiParam({ name: "id" })
    @ApiOperation({ summary: "Clear a task's run history" })
    async clearRuns(@Param("id") id: string) {
        const result = await this.tasks.clearRuns(id);
        return ApiResponse.success(result, `${result.deleted} run(s) cleared`);
    }
}
