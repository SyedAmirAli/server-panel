import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarClock, Eye, Globe, HardDriveDownload, Pencil, Play, Plus, Trash2 } from "lucide-react";
import type { ScheduledTaskRunView, ScheduledTaskView } from "@appszone/shared";
import { api } from "@/lib/api";
import type { PaginatedResult } from "@/lib/types";
import { usePaginated } from "@/hooks/usePaginated";
import { toastError, toastSuccess } from "@/lib/toast";
import { describeSchedule, relativeTime } from "@/lib/schedule";
import { PageHeader } from "@/components/ui/PageHeader";
import { Spinner } from "@/components/ui/Spinner";
import { EmptyState } from "@/components/ui/EmptyState";
import { ListToolbar, PrimaryActionButton } from "@/components/ui/ListToolbar";
import { ListPageCard, ListTableHead } from "@/components/ui/ListPageCard";
import { RowMenu, type RowMenuItem } from "@/components/ui/RowMenu";
import { Toggle } from "@/components/ui/Toggle";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { RunStatusBadge, TaskTypeBadge, taskTarget } from "@/pages/schedules/shared";

function fetcher(p: { page: number; limit: number; search: string }) {
    return api<PaginatedResult<ScheduledTaskView>>(
        `/admin/scheduled-tasks?page=${p.page}&limit=${p.limit}&search=${encodeURIComponent(p.search)}&orderBy=createdAt&order=desc`,
    );
}

/** Run a task now and report the outcome as a toast. Shared by the list and detail pages. */
export async function runTaskNow(task: ScheduledTaskView): Promise<ScheduledTaskRunView | null> {
    try {
        const run = await api<ScheduledTaskRunView>(`/admin/scheduled-tasks/${task.id}/run`, { method: "POST" });
        if (run.status === "success") {
            toastSuccess(task.type === "http" ? `“${task.name}” → HTTP ${run.httpStatus}` : `“${task.name}” finished`);
        } else if (run.status === "running") {
            toastSuccess("Still running — the result will appear in the run log");
        } else {
            toastError(`“${task.name}” failed: ${run.error ?? "unknown error"}`);
        }
        return run;
    } catch (err) {
        toastError(err instanceof Error ? err.message : "Run failed");
        return null;
    }
}

export function ScheduledTasks() {
    const navigate = useNavigate();
    const { data, meta, isLoading, search, limit, setPage, setLimit, setSearch, refresh } = usePaginated(fetcher);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [deleting, setDeleting] = useState<ScheduledTaskView | null>(null);
    const [deleteBusy, setDeleteBusy] = useState(false);

    async function toggle(task: ScheduledTaskView) {
        setBusyId(task.id);
        try {
            await api(`/admin/scheduled-tasks/${task.id}/toggle-active`, { method: "PATCH", body: { isActive: !task.isActive } });
            toastSuccess(task.isActive ? "Task paused" : "Task enabled");
            refresh();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not change status");
        } finally {
            setBusyId(null);
        }
    }

    async function run(task: ScheduledTaskView) {
        setBusyId(task.id);
        await runTaskNow(task);
        setBusyId(null);
        refresh();
    }

    async function confirmDelete() {
        if (!deleting) return;
        setDeleteBusy(true);
        try {
            await api(`/admin/scheduled-tasks/${deleting.id}`, { method: "DELETE" });
            toastSuccess("Task deleted");
            setDeleting(null);
            refresh();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Delete failed");
        } finally {
            setDeleteBusy(false);
        }
    }

    return (
        <>
            <PageHeader
                title="Scheduled Tasks"
                description="Cron jobs you define here: call any API on a schedule, or delete old files from a bucket folder. Every run is logged with its response."
                breadcrumb={[{ label: "Automation" }, { label: "Scheduled Tasks", active: true }]}
                onRefresh={refresh}
                refreshing={isLoading}
            />

            <ListToolbar
                limit={limit}
                onLimitChange={setLimit}
                search={search}
                onSearchChange={setSearch}
                searchPlaceholder="Search by name, URL or folder…"
                action={
                    <PrimaryActionButton icon={Plus} onClick={() => navigate("/schedules/new")}>
                        New task
                    </PrimaryActionButton>
                }
            />

            <ListPageCard meta={meta} onPageChange={setPage}>
                {isLoading && data.length === 0 ? (
                    <div className="flex items-center justify-center py-16">
                        <Spinner size="lg" />
                    </div>
                ) : data.length === 0 ? (
                    <EmptyState
                        icon={CalendarClock}
                        title="No scheduled tasks yet"
                        description="Create one to call an API on a schedule or clean up old files in a bucket."
                        action={
                            <button
                                onClick={() => navigate("/schedules/new")}
                                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                            >
                                <Plus size={14} /> New task
                            </button>
                        }
                    />
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                            <thead>
                                <tr className="border-b border-gray-100 bg-gray-50/90">
                                    {["Task", "Schedule", "Next run", "Last run", "Active"].map((h) => (
                                        <ListTableHead key={h}>{h}</ListTableHead>
                                    ))}
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-50">
                                {data.map((task) => {
                                    const items: RowMenuItem[] = [
                                        { key: "open", label: "Open & run log", icon: Eye, onClick: () => navigate(`/schedules/${task.id}`) },
                                        { key: "run", label: "Run now", icon: Play, loading: busyId === task.id, onClick: () => run(task) },
                                        { key: "edit", label: "Edit", icon: Pencil, onClick: () => navigate(`/schedules/${task.id}/edit`) },
                                        { key: "delete", label: "Delete", icon: Trash2, tone: "danger", onClick: () => setDeleting(task) },
                                    ];
                                    const Icon = task.type === "http" ? Globe : HardDriveDownload;
                                    return (
                                        <tr key={task.id} className="hover:bg-gray-50/50">
                                            <td className="px-4 py-3">
                                                <div className="flex items-center gap-1">
                                                    <RowMenu items={items} align="left" />
                                                    <Icon size={15} className="shrink-0 text-gray-400" />
                                                    <div className="ml-1 min-w-0">
                                                        <Link to={`/schedules/${task.id}`} className="font-medium text-gray-900 hover:text-indigo-600">
                                                            {task.name}
                                                        </Link>
                                                        <div className="mt-0.5 flex min-w-0 items-center gap-1.5">
                                                            <TaskTypeBadge task={task} />
                                                            <span className="max-w-[340px] truncate font-mono text-[11px] text-gray-500" title={taskTarget(task)}>
                                                                {taskTarget(task)}
                                                            </span>
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-4 py-3 text-gray-600">{describeSchedule(task)}</td>
                                            <td className="px-4 py-3 text-nowrap text-gray-600" title={task.nextRunAt ?? ""}>
                                                {task.isActive ? relativeTime(task.nextRunAt) : <span className="text-gray-400">paused</span>}
                                            </td>
                                            <td className="px-4 py-3 text-nowrap">
                                                {task.lastRunAt ? (
                                                    <span className="flex items-center gap-2">
                                                        <RunStatusBadge status={task.lastStatus} />
                                                        <span className="text-xs text-gray-500" title={task.lastRunAt}>
                                                            {relativeTime(task.lastRunAt)}
                                                        </span>
                                                    </span>
                                                ) : (
                                                    <span className="text-gray-400">never</span>
                                                )}
                                            </td>
                                            <td className="px-4 py-3">
                                                <Toggle checked={task.isActive} onChange={() => toggle(task)} disabled={busyId === task.id} />
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </ListPageCard>

            <ConfirmModal
                isOpen={!!deleting}
                title="Delete scheduled task"
                message={
                    <>
                        Delete <strong>{deleting?.name}</strong> and its run history? It will stop running immediately.
                    </>
                }
                confirmLabel="Delete"
                busy={deleteBusy}
                onConfirm={confirmDelete}
                onClose={() => setDeleting(null)}
            />
        </>
    );
}
