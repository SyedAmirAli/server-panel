-- CreateTable
CREATE TABLE "scheduled_tasks" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "type" VARCHAR(32) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "scheduleType" VARCHAR(16) NOT NULL DEFAULT 'cron',
    "cronExpression" VARCHAR(120),
    "runAt" TIMESTAMP(3),
    "timezone" VARCHAR(64) NOT NULL DEFAULT 'UTC',
    "method" VARCHAR(10),
    "url" TEXT,
    "headers" JSONB,
    "query" JSONB,
    "body" JSONB,
    "authType" VARCHAR(16) NOT NULL DEFAULT 'none',
    "authHeaderName" VARCHAR(120),
    "authValueEnc" TEXT,
    "timeoutMs" INTEGER NOT NULL DEFAULT 30000,
    "bucketId" TEXT,
    "prefix" VARCHAR(1024),
    "olderThanDays" INTEGER,
    "recursive" BOOLEAN NOT NULL DEFAULT true,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" VARCHAR(16),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scheduled_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scheduled_task_runs" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "trigger" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "durationMs" INTEGER,
    "httpStatus" INTEGER,
    "request" JSONB,
    "response" JSONB,
    "error" TEXT,

    CONSTRAINT "scheduled_task_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "scheduled_tasks_isActive_idx" ON "scheduled_tasks"("isActive");

-- CreateIndex
CREATE INDEX "scheduled_tasks_type_idx" ON "scheduled_tasks"("type");

-- CreateIndex
CREATE INDEX "scheduled_tasks_bucketId_idx" ON "scheduled_tasks"("bucketId");

-- CreateIndex
CREATE INDEX "scheduled_task_runs_taskId_startedAt_idx" ON "scheduled_task_runs"("taskId", "startedAt");

-- CreateIndex
CREATE INDEX "scheduled_task_runs_startedAt_idx" ON "scheduled_task_runs"("startedAt");

-- AddForeignKey
ALTER TABLE "scheduled_tasks" ADD CONSTRAINT "scheduled_tasks_bucketId_fkey" FOREIGN KEY ("bucketId") REFERENCES "buckets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scheduled_task_runs" ADD CONSTRAINT "scheduled_task_runs_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "scheduled_tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

