import { PartialType } from "@nestjs/swagger";
import { CreateScheduledTaskDto } from "@/modules/scheduled-tasks/dto/create-scheduled-task.dto";

export class UpdateScheduledTaskDto extends PartialType(CreateScheduledTaskDto) {}
