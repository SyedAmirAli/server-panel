/* ─── Scheduled tasks (cron jobs) ────────────────────────────── */

export const SCHEDULED_TASK_TYPES = ["http", "bucket_cleanup"] as const;
export type ScheduledTaskType = (typeof SCHEDULED_TASK_TYPES)[number];

export const SCHEDULE_TYPES = ["cron", "once"] as const;
export type ScheduleType = (typeof SCHEDULE_TYPES)[number];

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export const TASK_AUTH_TYPES = ["none", "bearer", "api_key"] as const;
export type TaskAuthType = (typeof TASK_AUTH_TYPES)[number];

export type ScheduledTaskRunStatus = "running" | "success" | "error";

/** Create/update payload. Fields for the other task type are ignored. */
export interface CreateScheduledTaskDto {
  name: string;
  description?: string;
  type: ScheduledTaskType;
  isActive?: boolean;
  scheduleType: ScheduleType;
  cronExpression?: string;
  /** ISO date-time, for scheduleType "once". */
  runAt?: string;
  /** IANA zone the cron expression is read in, e.g. "Asia/Dhaka". */
  timezone?: string;

  // http
  method?: HttpMethod;
  url?: string;
  headers?: Record<string, string>;
  query?: Record<string, string | number | boolean>;
  body?: unknown;
  authType?: TaskAuthType;
  authHeaderName?: string;
  /** Token / key. On update: omit to keep the stored one, "" to clear it. */
  authValue?: string;
  timeoutMs?: number;

  // bucket_cleanup
  bucketId?: string; // bucket publicId
  prefix?: string;
  olderThanDays?: number;
  recursive?: boolean;
}

export type UpdateScheduledTaskDto = Partial<CreateScheduledTaskDto>;

export interface ScheduledTaskView {
  id: string;
  name: string;
  description: string | null;
  type: ScheduledTaskType;
  isActive: boolean;
  scheduleType: ScheduleType;
  cronExpression: string | null;
  runAt: string | null;
  timezone: string;

  method: HttpMethod | null;
  url: string | null;
  headers: Record<string, string> | null;
  query: Record<string, string | number | boolean> | null;
  body: unknown;
  authType: TaskAuthType;
  authHeaderName: string | null;
  /** True when a token/key is stored (the value itself is never returned). */
  hasAuthValue: boolean;
  timeoutMs: number;

  bucketId: string | null; // bucket publicId
  bucketName: string | null;
  prefix: string | null;
  olderThanDays: number | null;
  recursive: boolean;

  nextRunAt: string | null;
  lastRunAt: string | null;
  lastStatus: ScheduledTaskRunStatus | null;
  createdAt: string;
  updatedAt: string;
}

export interface ScheduledTaskRunView {
  id: string;
  taskId: string;
  trigger: "schedule" | "manual";
  status: ScheduledTaskRunStatus;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  httpStatus: number | null;
  request: unknown;
  response: unknown;
  error: string | null;
}

/** Result of previewing a schedule: the next fire times, or why it is invalid. */
export interface SchedulePreview {
  valid: boolean;
  error: string | null;
  nextRuns: string[];
}

/** Dry run of a bucket cleanup: what would be deleted right now. */
export interface CleanupPreview {
  scanned: number;
  matched: number;
  matchedBytes: number;
  skippedLocked: number;
  sample: { key: string; size: number; lastModified: string | null }[];
}
