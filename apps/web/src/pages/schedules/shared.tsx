import type { ScheduledTaskRunStatus, ScheduledTaskView } from "@appszone/shared";
import { Badge } from "@/components/ui/Badge";

export function RunStatusBadge({ status }: { status: ScheduledTaskRunStatus | null }) {
    if (status === "success") return <Badge variant="success">Success</Badge>;
    if (status === "error") return <Badge variant="error">Failed</Badge>;
    if (status === "running") return <Badge variant="queued">Running</Badge>;
    return <Badge variant="neutral">—</Badge>;
}

export function TaskTypeBadge({ task }: { task: Pick<ScheduledTaskView, "type" | "method"> }) {
    return task.type === "http" ? (
        <span className="rounded bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-700">{task.method ?? "GET"}</span>
    ) : (
        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700">CLEANUP</span>
    );
}

/** One-line summary of what a task acts on. */
export function taskTarget(task: ScheduledTaskView): string {
    if (task.type === "http") return task.url ?? "";
    const folder = task.prefix ? `/${task.prefix}` : " (whole bucket)";
    return `${task.bucketName ?? "?"}${folder} · older than ${task.olderThanDays}d${task.recursive ? "" : " · top level only"}`;
}
