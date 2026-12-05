import { Suspense, lazy, useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronDown, ChevronRight, Eraser, FlaskConical, Pencil, Play, Trash2 } from "lucide-react";
import type { CleanupPreview, ScheduledTaskRunView, ScheduledTaskView } from "@appszone/shared";
import { api } from "@/lib/api";
import type { PageMeta, PaginatedResult } from "@/lib/types";
import { toastError, toastSuccess } from "@/lib/toast";
import { formatBytes } from "@/lib/format";
import { describeSchedule, formatInZone, relativeTime } from "@/lib/schedule";
import { PageHeader } from "@/components/ui/PageHeader";
import { Spinner } from "@/components/ui/Spinner";
import { Toggle } from "@/components/ui/Toggle";
import { Modal } from "@/components/ui/Modal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Pagination } from "@/components/ui/Pagination";
import { EmptyState } from "@/components/ui/EmptyState";
import { RunStatusBadge, TaskTypeBadge, taskTarget } from "@/pages/schedules/shared";
import { runTaskNow } from "@/pages/schedules/ScheduledTasks";

const JsonEditor = lazy(() => import("@/components/ui/JsonEditor"));

const btnCls =
    "flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50";

export function ScheduledTaskDetail() {
    const { id = "" } = useParams();
    const navigate = useNavigate();
    const [task, setTask] = useState<ScheduledTaskView | null>(null);
    const [runs, setRuns] = useState<ScheduledTaskRunView[]>([]);
    const [meta, setMeta] = useState<PageMeta | null>(null);
    const [page, setPage] = useState(1);
    const [loading, setLoading] = useState(true);
    const [running, setRunning] = useState(false);
    const [toggling, setToggling] = useState(false);
    const [expanded, setExpanded] = useState<string | null>(null);
    const [confirm, setConfirm] = useState<"delete" | "clear" | null>(null);
    const [confirmBusy, setConfirmBusy] = useState(false);
    const [preview, setPreview] = useState<CleanupPreview | null>(null);
    const [previewing, setPreviewing] = useState(false);

    const load = useCallback(async () => {
        try {
            const [t, r] = await Promise.all([
                api<ScheduledTaskView>(`/admin/scheduled-tasks/${id}`),
                api<PaginatedResult<ScheduledTaskRunView>>(`/admin/scheduled-tasks/${id}/runs?page=${page}&limit=20`),
            ]);
            setTask(t);
            setRuns(r.data);
            setMeta({ total: r.total, perPage: r.perPage, currentPage: r.currentPage, lastPage: r.lastPage, from: r.from, to: r.to });
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not load task");
        } finally {
            setLoading(false);
        }
    }, [id, page]);

    useEffect(() => {
        load();
    }, [load]);

    // Poll while a run is in progress so its result shows up without a manual refresh.
    const anyRunning = runs.some((r) => r.status === "running");
    useEffect(() => {
        if (!anyRunning) return;
        const t = setInterval(load, 4000);
        return () => clearInterval(t);
    }, [anyRunning, load]);

    async function runNow() {
        if (!task) return;
        setRunning(true);
        const run = await runTaskNow(task);
        setRunning(false);
        if (run) setExpanded(run.id);
        setPage(1);
        load();
    }

    async function toggle() {
        if (!task) return;
        setToggling(true);
        try {
            setTask(await api<ScheduledTaskView>(`/admin/scheduled-tasks/${id}/toggle-active`, { method: "PATCH", body: { isActive: !task.isActive } }));
            toastSuccess(task.isActive ? "Task paused" : "Task enabled");
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not change status");
        } finally {
            setToggling(false);
        }
    }

    async function dryRun() {
        setPreviewing(true);
        try {
            setPreview(await api<CleanupPreview>(`/admin/scheduled-tasks/${id}/preview-cleanup`, { method: "POST" }));
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Dry run failed");
        } finally {
            setPreviewing(false);
        }
    }

    async function confirmAction() {
        setConfirmBusy(true);
        try {
            if (confirm === "delete") {
                await api(`/admin/scheduled-tasks/${id}`, { method: "DELETE" });
                toastSuccess("Task deleted");
                navigate("/schedules", { replace: true });
                return;
            }
            await api(`/admin/scheduled-tasks/${id}/runs`, { method: "DELETE" });
            toastSuccess("Run history cleared");
            setConfirm(null);
            setPage(1);
            load();
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Action failed");
        } finally {
            setConfirmBusy(false);
        }
    }

    if (loading && !task) {
        return (
            <div className="flex justify-center py-24">
                <Spinner size="lg" />
            </div>
        );
    }
    if (!task) return <EmptyState icon={Play} title="Task not found" description="It may have been deleted." />;

    return (
        <>
            <PageHeader
                title={task.name}
                description={task.description ?? undefined}
                breadcrumb={[{ label: "Automation" }, { label: "Scheduled Tasks" }, { label: task.name, active: true }]}
                onRefresh={load}
                refreshing={loading}
                actions={
                    <>
                        {task.type === "bucket_cleanup" && (
                            <button onClick={dryRun} disabled={previewing} className={btnCls} title="List what would be deleted now, without deleting">
                                {previewing ? <Spinner size="sm" /> : <FlaskConical size={15} />} Dry run
                            </button>
                        )}
                        <button onClick={() => navigate(`/schedules/${id}/edit`)} className={btnCls}>
                            <Pencil size={15} /> Edit
                        </button>
                        <button onClick={() => setConfirm("delete")} className={`${btnCls} text-red-600 hover:bg-red-50`}>
                            <Trash2 size={15} /> Delete
                        </button>
                        <button
                            onClick={runNow}
                            disabled={running}
                            className="flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
                        >
                            {running ? <Spinner size="sm" /> : <Play size={15} />} Run now
                        </button>
                    </>
                }
            />

            <div className="mb-5 grid gap-3 md:grid-cols-3">
                <InfoCard label="Target">
                    <div className="flex items-center gap-1.5">
                        <TaskTypeBadge task={task} />
                        <span className="truncate font-mono text-xs text-gray-700" title={taskTarget(task)}>
                            {taskTarget(task)}
                        </span>
                    </div>
                    {task.type === "http" && task.authType !== "none" && (
                        <p className="mt-1 text-xs text-gray-500">
                            Auth: {task.authType === "bearer" ? "Bearer token" : `API key in ${task.authHeaderName}`} {task.hasAuthValue ? "✓" : "(missing)"}
                        </p>
                    )}
                </InfoCard>
                <InfoCard label="Schedule">
                    <p className="text-sm text-gray-800">{describeSchedule(task)}</p>
                    <div className="mt-1 flex items-center gap-2 text-xs text-gray-500">
                        <Toggle checked={task.isActive} onChange={toggle} disabled={toggling} />
                        {task.isActive
                            ? task.nextRunAt
                                ? `Next: ${formatInZone(task.nextRunAt, task.timezone)} (${relativeTime(task.nextRunAt)})`
                                : "Active — no upcoming run"
                            : "Paused"}
                    </div>
                </InfoCard>
                <InfoCard label="Last run">
                    {task.lastRunAt ? (
                        <div className="flex items-center gap-2 text-sm">
                            <RunStatusBadge status={task.lastStatus} />
                            <span className="text-gray-600" title={task.lastRunAt}>
                                {relativeTime(task.lastRunAt)}
                            </span>
                        </div>
                    ) : (
                        <p className="text-sm text-gray-400">Never run</p>
                    )}
                </InfoCard>
            </div>

            <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
                <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3">
                    <h2 className="text-sm font-semibold text-gray-900">
                        Run log {meta ? <span className="font-normal text-gray-400">({meta.total})</span> : null}
                    </h2>
                    {runs.length > 0 && (
                        <button onClick={() => setConfirm("clear")} className="flex items-center gap-1 text-xs font-medium text-gray-500 hover:text-red-600">
                            <Eraser size={13} /> Clear history
                        </button>
                    )}
                </div>
                {runs.length === 0 ? (
                    <EmptyState icon={Play} title="No runs yet" description="Runs appear here when the schedule fires or you press Run now." />
                ) : (
                    <ul className="divide-y divide-gray-50">
                        {runs.map((run) => (
                            <RunRow key={run.id} run={run} task={task} open={expanded === run.id} onToggle={() => setExpanded(expanded === run.id ? null : run.id)} />
                        ))}
                    </ul>
                )}
                {meta && meta.lastPage > 1 && <Pagination meta={meta} onPageChange={setPage} />}
            </div>

            {preview && (
                <Modal isOpen onClose={() => setPreview(null)} title="Dry run — nothing was deleted" size="lg">
                    <div className="space-y-3 text-sm">
                        <div className="grid grid-cols-3 gap-2">
                            <Stat label="Files scanned" value={preview.scanned.toLocaleString()} />
                            <Stat label="Would delete" value={`${preview.matched.toLocaleString()} (${formatBytes(preview.matchedBytes)})`} />
                            <Stat label="Skipped (locked)" value={preview.skippedLocked.toLocaleString()} />
                        </div>
                        {preview.sample.length > 0 ? (
                            <div className="max-h-72 overflow-y-auto rounded-lg border border-gray-100">
                                <table className="w-full text-xs">
                                    <tbody className="divide-y divide-gray-50">
                                        {preview.sample.map((f) => (
                                            <tr key={f.key}>
                                                <td className="truncate px-3 py-1.5 font-mono text-gray-700" title={f.key}>
                                                    {f.key}
                                                </td>
                                                <td className="px-3 py-1.5 text-right text-gray-500">{formatBytes(f.size)}</td>
                                                <td className="whitespace-nowrap px-3 py-1.5 text-right text-gray-500">
                                                    {f.lastModified ? relativeTime(f.lastModified) : "—"}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <p className="text-gray-500">Nothing is old enough to delete right now.</p>
                        )}
                        {preview.matched > preview.sample.length && (
                            <p className="text-xs text-gray-400">Showing the first {preview.sample.length} of {preview.matched.toLocaleString()} files.</p>
                        )}
                    </div>
                </Modal>
            )}

            <ConfirmModal
                isOpen={!!confirm}
                title={confirm === "delete" ? "Delete scheduled task" : "Clear run history"}
                message={
                    confirm === "delete" ? (
                        <>
                            Delete <strong>{task.name}</strong> and its run history? It stops running immediately.
                        </>
                    ) : (
                        "Delete every logged run of this task? The task itself is kept."
                    )
                }
                confirmLabel={confirm === "delete" ? "Delete" : "Clear"}
                busy={confirmBusy}
                onConfirm={confirmAction}
                onClose={() => setConfirm(null)}
            />
        </>
    );
}

function InfoCard({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="min-w-0 rounded-2xl border border-gray-200 bg-white px-4 py-3.5 shadow-sm">
            <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-gray-400">{label}</p>
            {children}
        </div>
    );
}

function Stat({ label, value }: { label: string; value: string }) {
    return (
        <div className="rounded-lg bg-gray-50 px-3 py-2">
            <p className="text-[11px] text-gray-500">{label}</p>
            <p className="font-semibold text-gray-900">{value}</p>
        </div>
    );
}

/** Short outcome shown on the collapsed row. */
function runSummary(run: ScheduledTaskRunView, task: ScheduledTaskView): string {
    if (run.status === "running") return "In progress…";
    if (task.type === "http") return run.httpStatus ? `HTTP ${run.httpStatus}` : run.error ?? "";
    const r = run.response as { deleted?: number; deletedBytes?: number; scanned?: number } | null;
    if (r && typeof r.deleted === "number") {
        return `Deleted ${r.deleted.toLocaleString()} file(s) (${formatBytes(r.deletedBytes ?? 0)}) of ${r.scanned?.toLocaleString()} scanned`;
    }
    return run.error ?? "";
}

function RunRow({ run, task, open, onToggle }: { run: ScheduledTaskRunView; task: ScheduledTaskView; open: boolean; onToggle: () => void }) {
    const responseBody = (run.response as { body?: unknown } | null)?.body;
    return (
        <li>
            <button onClick={onToggle} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-gray-50/60">
                {open ? <ChevronDown size={14} className="text-gray-400" /> : <ChevronRight size={14} className="text-gray-400" />}
                <RunStatusBadge status={run.status} />
                <span className="w-44 shrink-0 text-gray-700" title={run.startedAt}>
                    {formatInZone(run.startedAt)}
                </span>
                <span className="w-16 shrink-0 text-xs text-gray-400">{run.trigger === "manual" ? "manual" : "schedule"}</span>
                <span className={`min-w-0 flex-1 truncate ${run.status === "error" ? "text-red-600" : "text-gray-600"}`}>{runSummary(run, task)}</span>
                <span className="shrink-0 text-xs text-gray-400">{run.durationMs !== null ? `${run.durationMs} ms` : ""}</span>
            </button>
            {open && (
                <div className="space-y-3 bg-gray-50/60 px-4 pb-4 pt-1">
                    {run.error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{run.error}</p>}
                    <Suspense fallback={<Spinner size="sm" />}>
                        <div className="grid gap-3 lg:grid-cols-2">
                            <div>
                                <p className="mb-1 text-xs font-medium text-gray-500">{task.type === "http" ? "Request" : "Settings used"}</p>
                                <JsonEditor readOnly value={JSON.stringify(run.request ?? null, null, 2)} height={260} />
                            </div>
                            <div>
                                <p className="mb-1 text-xs font-medium text-gray-500">
                                    {task.type === "http" ? "Response body" : "Result"}
                                    {(run.response as { bodyTruncated?: boolean } | null)?.bodyTruncated && " (truncated to 64 KB)"}
                                </p>
                                <JsonEditor
                                    readOnly
                                    value={
                                        task.type === "http"
                                            ? typeof responseBody === "string"
                                                ? JSON.stringify(responseBody)
                                                : JSON.stringify(responseBody ?? null, null, 2)
                                            : JSON.stringify(run.response ?? null, null, 2)
                                    }
                                    height={260}
                                />
                            </div>
                        </div>
                        {task.type === "http" && run.response !== null && (
                            <details className="text-xs text-gray-600">
                                <summary className="cursor-pointer font-medium text-gray-500">Response headers</summary>
                                <div className="mt-2">
                                    <JsonEditor readOnly value={JSON.stringify((run.response as { headers?: unknown }).headers ?? {}, null, 2)} height={160} />
                                </div>
                            </details>
                        )}
                    </Suspense>
                </div>
            )}
        </li>
    );
}
