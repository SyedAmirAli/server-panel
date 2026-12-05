import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
    IsBoolean,
    IsDateString,
    IsIn,
    IsInt,
    IsObject,
    IsOptional,
    IsString,
    Max,
    MaxLength,
    Min,
    MinLength,
} from "class-validator";
import {
    HTTP_METHODS,
    SCHEDULE_TYPES,
    SCHEDULED_TASK_TYPES,
    TASK_AUTH_TYPES,
    type CreateScheduledTaskDto as ICreateScheduledTaskDto,
    type HttpMethod,
    type ScheduleType,
    type ScheduledTaskType,
    type TaskAuthType,
} from "@appszone/shared";

export class CreateScheduledTaskDto implements ICreateScheduledTaskDto {
    @ApiProperty({ example: "Ping health endpoint" })
    @IsString()
    @MinLength(1)
    @MaxLength(255)
    name: string;

    @ApiPropertyOptional({ example: "Keeps the free-tier app warm." })
    @IsOptional()
    @IsString()
    @MaxLength(2000)
    description?: string;

    @ApiProperty({ enum: SCHEDULED_TASK_TYPES, example: "http" })
    @IsIn(SCHEDULED_TASK_TYPES)
    type: ScheduledTaskType;

    @ApiPropertyOptional({ example: true })
    @IsOptional()
    @IsBoolean()
    isActive?: boolean;

    @ApiProperty({ enum: SCHEDULE_TYPES, example: "cron", description: "cron = repeat on cronExpression; once = run a single time at runAt." })
    @IsIn(SCHEDULE_TYPES)
    scheduleType: ScheduleType;

    @ApiPropertyOptional({ example: "0 3 * * *", description: "5-field cron (or 6 with seconds). Required for scheduleType=cron." })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    cronExpression?: string;

    @ApiPropertyOptional({ example: "2026-12-31T18:00:00.000Z", description: "Required for scheduleType=once." })
    @IsOptional()
    @IsDateString()
    runAt?: string;

    @ApiPropertyOptional({ example: "Asia/Dhaka", description: "IANA time zone the cron expression is read in (default UTC)." })
    @IsOptional()
    @IsString()
    @MaxLength(64)
    timezone?: string;

    /* ── http ── */

    @ApiPropertyOptional({ enum: HTTP_METHODS, example: "GET" })
    @IsOptional()
    @IsIn(HTTP_METHODS)
    method?: HttpMethod;

    @ApiPropertyOptional({ example: "https://example.com/api/health" })
    @IsOptional()
    @IsString()
    @MaxLength(4000)
    url?: string;

    @ApiPropertyOptional({ example: { Accept: "application/json" }, description: "Header name → value (strings)." })
    @IsOptional()
    @IsObject()
    headers?: Record<string, string>;

    @ApiPropertyOptional({ example: { page: 1 }, description: "Query parameter name → value; appended to the URL." })
    @IsOptional()
    @IsObject()
    query?: Record<string, string | number | boolean>;

    @ApiPropertyOptional({ example: { hello: "world" }, description: "JSON body (ignored for GET/HEAD)." })
    @IsOptional()
    body?: unknown;

    @ApiPropertyOptional({ enum: TASK_AUTH_TYPES, example: "bearer" })
    @IsOptional()
    @IsIn(TASK_AUTH_TYPES)
    authType?: TaskAuthType;

    @ApiPropertyOptional({ example: "X-API-Key", description: "Header for authType=api_key (default X-API-Key)." })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    authHeaderName?: string;

    @ApiPropertyOptional({ description: "Bearer token or API key. Stored encrypted. On update: omit to keep, empty string to clear." })
    @IsOptional()
    @IsString()
    @MaxLength(8000)
    authValue?: string;

    @ApiPropertyOptional({ example: 30000, description: "Request timeout in ms (1s–120s)." })
    @IsOptional()
    @IsInt()
    @Min(1000)
    @Max(120000)
    timeoutMs?: number;

    /* ── bucket_cleanup ── */

    @ApiPropertyOptional({ example: "A1B2C3D4E5F6", description: "Bucket publicId." })
    @IsOptional()
    @IsString()
    bucketId?: string;

    @ApiPropertyOptional({ example: "backups/daily", description: "Folder to clean; empty = the whole bucket." })
    @IsOptional()
    @IsString()
    @MaxLength(1024)
    prefix?: string;

    @ApiPropertyOptional({ example: 7, description: "Delete files last modified more than this many days ago." })
    @IsOptional()
    @IsInt()
    @Min(0)
    @Max(36500)
    olderThanDays?: number;

    @ApiPropertyOptional({ example: true, description: "Include files in sub-folders (default true)." })
    @IsOptional()
    @IsBoolean()
    recursive?: boolean;
}
