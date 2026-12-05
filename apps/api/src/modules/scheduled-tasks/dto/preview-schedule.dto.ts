import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsDateString, IsIn, IsOptional, IsString, MaxLength } from "class-validator";
import { SCHEDULE_TYPES, type ScheduleType } from "@appszone/shared";

export class PreviewScheduleDto {
    @ApiPropertyOptional({ enum: SCHEDULE_TYPES, example: "cron" })
    @IsIn(SCHEDULE_TYPES)
    scheduleType: ScheduleType;

    @ApiPropertyOptional({ example: "0 3 * * *" })
    @IsOptional()
    @IsString()
    @MaxLength(120)
    cronExpression?: string;

    @ApiPropertyOptional({ example: "2026-12-31T18:00:00.000Z" })
    @IsOptional()
    @IsDateString()
    runAt?: string;

    @ApiPropertyOptional({ example: "Asia/Dhaka" })
    @IsOptional()
    @IsString()
    @MaxLength(64)
    timezone?: string;
}
