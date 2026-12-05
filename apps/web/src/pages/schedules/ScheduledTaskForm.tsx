import { Suspense, lazy, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ChevronRight, CornerLeftUp, Folder, Globe, HardDriveDownload, Save } from "lucide-react";
import type {
    BucketView,
    CreateScheduledTaskDto,
    HttpMethod,
    ScheduledTaskType,
    ScheduledTaskView,
    StorageListEntry,
    StorageListResult,
    TaskAuthType,
} from "@appszone/shared";
import { api } from "@/lib/api";
import { toastError, toastSuccess } from "@/lib/toast";
import { defaultSchedule, fromTask, toSchedulePayload, type ScheduleState } from "@/lib/schedule";
import { PageHeader } from "@/components/ui/PageHeader";
import { Spinner } from "@/components/ui/Spinner";
import { Toggle } from "@/components/ui/Toggle";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { parseJsonText } from "@/lib/json";
import { ScheduleBuilder } from "@/pages/schedules/ScheduleBuilder";

// Runtime values from @appszone/shared don't bundle (it is CommonJS); only its types are used here.
const HTTP_METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];

const JsonEditor = lazy(() => import("@/components/ui/JsonEditor"));

const baseInput =
    "h-9 rounded-lg border border-gray-200 bg-white px-3 text-sm placeholder-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100";
const inputCls = `${baseInput} w-full`;
const labelCls = "mb-1.5 block text-xs font-medium text-gray-700";

type JsonTab = "query" | "headers" | "body";

interface FormState {
    name: string;
    description: string;
    isActive: boolean;
    type: ScheduledTaskType;
    method: HttpMethod;
    url: string;
    authType: TaskAuthType;
    authHeaderName: string;
    authValue: string;
    hasStoredAuth: boolean;
    timeoutSec: number;
    queryText: string;
    headersText: string;
    bodyText: string;
    bucketId: string;
    prefix: string;
    olderThanDays: number;
    recursive: boolean;
}

const emptyForm: FormState = {
    name: "",
    description: "",
    isActive: true,
    type: "http",
    method: "GET",
    url: "",
    authType: "none",
    authHeaderName: "X-API-Key",
    authValue: "",
    hasStoredAuth: false,
    timeoutSec: 30,
    queryText: "{\n  \n}",
    headersText: '{\n  "Accept": "application/json"\n}',
    bodyText: "{\n  \n}",
    bucketId: "",
    prefix: "",
    olderThanDays: 7,
    recursive: true,
};

const pretty = (v: unknown) => (v === null || v === undefined ? "" : JSON.stringify(v, null, 2));
const DAY_CHIPS = [1, 3, 5, 7, 10, 15, 30, 60, 90];

/** An empty object in the editor means "nothing" — don't store `{}`. */
function jsonField(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
    const parsed = parseJsonText(text);
    if (!parsed.ok) return parsed;
    const v = parsed.value;
    if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0) return { ok: true, value: null };
    return { ok: true, value: v === undefined ? null : v };
}

export function ScheduledTaskForm() {
    const { id } = useParams();
    const editing = !!id;
    const navigate = useNavigate();

    const [form, setForm] = useState<FormState>(emptyForm);
    const [schedule, setSchedule] = useState<ScheduleState>(defaultSchedule);
    const [jsonTab, setJsonTab] = useState<JsonTab>("headers");
    const [buckets, setBuckets] = useState<BucketView[]>([]);
    const [loading, setLoading] = useState(editing);
    const [saving, setSaving] = useState(false);

    const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setForm((f) => ({ ...f, [k]: v }));

    useEffect(() => {
        api<{ data: BucketView[] }>("/admin/storage/buckets?limit=100")
            .then((r) => setBuckets(r.data))
            .catch(() => setBuckets([]));
    }, []);

    useEffect(() => {
        if (!id) return;
        api<ScheduledTaskView>(`/admin/scheduled-tasks/${id}`)
            .then((t) => {
                setForm({
                    ...emptyForm,
                    name: t.name,
                    description: t.description ?? "",
                    isActive: t.isActive,
                    type: t.type,
                    method: t.method ?? "GET",
                    url: t.url ?? "",
                    authType: t.authType,
                    authHeaderName: t.authHeaderName ?? "X-API-Key",
                    hasStoredAuth: t.hasAuthValue,
                    timeoutSec: Math.round(t.timeoutMs / 1000),
                    queryText: pretty(t.query) || emptyForm.queryText,
                    headersText: pretty(t.headers) || "{\n  \n}",
                    bodyText: pretty(t.body) || emptyForm.bodyText,
                    bucketId: t.bucketId ?? "",
                    prefix: t.prefix ?? "",
                    olderThanDays: t.olderThanDays ?? 7,
                    recursive: t.recursive,
                });
                setSchedule(fromTask(t));
            })
            .catch((err) => toastError(err instanceof Error ? err.message : "Could not load task"))
            .finally(() => setLoading(false));
    }, [id]);

    const bodyAllowed = form.method !== "GET" && form.method !== "HEAD";
    const parsed = { query: jsonField(form.queryText), headers: jsonField(form.headersText), body: jsonField(form.bodyText) };

    async function save() {
        if (!form.name.trim()) return toastError("Give the task a name");
        const payload: CreateScheduledTaskDto = {
            name: form.name.trim(),
            description: form.description,
            isActive: form.isActive,
            type: form.type,
            ...toSchedulePayload(schedule),
        };

        if (form.type === "http") {
            for (const [k, p] of Object.entries(parsed) as [JsonTab, ReturnType<typeof jsonField>][]) {
                if (k === "body" && !bodyAllowed) continue;
                if (!p.ok) {
                    setJsonTab(k);
                    return toastError(`${k} is not valid JSON: ${p.error}`);
                }
            }
            Object.assign(payload, {
                method: form.method,
                url: form.url.trim(),
                query: (parsed.query as { value: unknown }).value,
                headers: (parsed.headers as { value: unknown }).value,
                body: bodyAllowed ? (parsed.body as { value: unknown }).value : null,
                authType: form.authType,
                authHeaderName: form.authType === "api_key" ? form.authHeaderName.trim() || "X-API-Key" : undefined,
                timeoutMs: Math.round(form.timeoutSec * 1000),
            });
            // Blank token while editing = keep the stored one.
            if (form.authType !== "none" && (form.authValue || !form.hasStoredAuth)) payload.authValue = form.authValue;
        } else {
            Object.assign(payload, {
                bucketId: form.bucketId,
                prefix: form.prefix,
                olderThanDays: form.olderThanDays,
                recursive: form.recursive,
            });
        }

        setSaving(true);
        try {
            const saved = await api<ScheduledTaskView>(editing ? `/admin/scheduled-tasks/${id}` : "/admin/scheduled-tasks", {
                method: editing ? "PUT" : "POST",
                body: payload,
            });
            toastSuccess(editing ? "Task updated" : "Task created");
            navigate(`/schedules/${saved.id}`, { replace: true });
        } catch (err) {
            toastError(err instanceof Error ? err.message : "Could not save");
        } finally {
            setSaving(false);
        }
    }

    if (loading) {
        return (
            <div className="flex justify-center py-24">
                <Spinner size="lg" />
            </div>
        );
    }

    const jsonText = { query: form.queryText, headers: form.headersText, body: form.bodyText }[jsonTab];
    const jsonError = (() => {
        const p = parsed[jsonTab];
        return p.ok ? null : p.error;
    })();

    return (
        <>
            <PageHeader
                title={editing ? `Edit “${form.name || "task"}”` : "New scheduled task"}
                description="Call an API or clean up a bucket folder on a schedule. Every run is logged with its result."
                breadcrumb={[{ label: "Automation" }, { label: "Scheduled Tasks" }, { label: editing ? "Edit" : "New", active: true }]}
            />

            <div className="max-w-4xl space-y-5">
                {/* Basics */}
                <Section title="Basics">
                    <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
                        <div>
                            <label className={labelCls}>
                                Name <span className="text-red-500">*</span>
                            </label>
                            <input className={inputCls} value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Nightly cache warm-up" maxLength={255} />
                        </div>
                        <div>
                            <label className={labelCls}>Active</label>
                            <div className="flex h-9 items-center gap-2 text-sm text-gray-600">
                                <Toggle checked={form.isActive} onChange={(v) => set("isActive", v)} />
                                {form.isActive ? "Runs on schedule" : "Paused"}
                            </div>
                        </div>
                    </div>
                    <div>
                        <label className={labelCls}>Description <span className="font-normal text-gray-400">optional</span></label>
                        <input className={inputCls} value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="What this task is for" />
                    </div>
                    <div>
                        <label className={labelCls}>What should it do?</label>
                        <div className="grid gap-2 sm:grid-cols-2">
                            <TypeCard
                                active={form.type === "http"}
                                onClick={() => set("type", "http")}
                                icon={Globe}
                                title="Call an API"
                                text="Send an HTTP request (with token, headers, query and JSON body) and log the response."
                            />
                            <TypeCard
                                active={form.type === "bucket_cleanup"}
                                onClick={() => set("type", "bucket_cleanup")}
                                icon={HardDriveDownload}
                                title="Clean up a bucket folder"
                                text="Delete files older than N days from a folder in one of your buckets."
                            />
                        </div>
                    </div>
                </Section>

                {form.type === "http" ? (
                    <Section title="Request">
                        <div className="flex gap-2">
                            <select className={`${baseInput} w-28 shrink-0 font-semibold`} value={form.method} onChange={(e) => set("method", e.target.value as HttpMethod)}>
                                {HTTP_METHODS.map((m) => (
                                    <option key={m}>{m}</option>
                                ))}
                            </select>
                            <input className={`${inputCls} font-mono`} value={form.url} onChange={(e) => set("url", e.target.value)} placeholder="https://api.example.com/v1/sync" />
                        </div>

                        <div className="grid gap-3 sm:grid-cols-[auto_1fr]">
                            <div>
                                <label className={labelCls}>Authorization</label>
                                <div className="flex gap-1 rounded-lg bg-gray-100 p-1">
                                    {(
                                        [
                                            ["none", "None"],
                                            ["bearer", "Bearer token"],
                                            ["api_key", "API key"],
                                        ] as [TaskAuthType, string][]
                                    ).map(([v, label]) => (
                                        <button
                                            key={v}
                                            type="button"
                                            onClick={() => set("authType", v)}
                                            className={`rounded-md px-3 py-1 text-sm font-medium ${
                                                form.authType === v ? "bg-white text-gray-900 shadow-sm" : "text-gray-500 hover:text-gray-700"
                                            }`}
                                        >
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            {form.authType !== "none" && (
                                <div className="grid gap-2 sm:grid-cols-[180px_1fr]">
                                    {form.authType === "api_key" ? (
                                        <div>
                                            <label className={labelCls}>Header name</label>
                                            <input className={inputCls} value={form.authHeaderName} onChange={(e) => set("authHeaderName", e.target.value)} placeholder="X-API-Key" />
                                        </div>
                                    ) : (
                                        <div>
                                            <label className={labelCls}>Header</label>
                                            <input className={`${inputCls} bg-gray-50 text-gray-500`} value="Authorization: Bearer …" disabled />
                                        </div>
                                    )}
                                    <div>
                                        <label className={labelCls}>
                                            {form.authType === "bearer" ? "Token" : "Key"}{" "}
                                            <span className="font-normal text-gray-400">stored encrypted</span>
                                        </label>
                                        <PasswordInput
                                            value={form.authValue}
                                            onChange={(v) => set("authValue", v)}
                                            placeholder={form.hasStoredAuth ? "•••••••• saved — leave blank to keep" : "Paste the token"}
                                        />
                                    </div>
                                </div>
                            )}
                        </div>

                        <div>
                            <div className="mb-2 flex items-center gap-1 border-b border-gray-100">
                                {(["query", "headers", "body"] as JsonTab[]).map((t) => {
                                    const err = !parsed[t].ok && (t !== "body" || bodyAllowed);
                                    return (
                                        <button
                                            key={t}
                                            type="button"
                                            onClick={() => setJsonTab(t)}
                                            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
                                                jsonTab === t ? "border-indigo-500 text-indigo-600" : "border-transparent text-gray-500 hover:text-gray-700"
                                            }`}
                                        >
                                            {t === "query" ? "Query params" : t === "headers" ? "Headers" : "Body"}
                                            {err && <span className="ml-1 text-red-500">•</span>}
                                        </button>
                                    );
                                })}
                                <span className="ml-auto pb-1 text-[11px] text-gray-400">JSON — an empty object sends nothing</span>
                            </div>
                            {jsonTab === "body" && !bodyAllowed ? (
                                <p className="rounded-lg border border-dashed border-gray-200 px-3 py-6 text-center text-sm text-gray-400">
                                    {form.method} requests have no body — switch the method to POST, PUT, PATCH or DELETE to send one.
                                </p>
                            ) : (
                                <>
                                    <Suspense fallback={<div className="flex h-[220px] items-center justify-center rounded-lg border border-gray-200"><Spinner /></div>}>
                                        <JsonEditor
                                            key={jsonTab}
                                            value={jsonText}
                                            height={220}
                                            onChange={(v) => set(jsonTab === "query" ? "queryText" : jsonTab === "headers" ? "headersText" : "bodyText", v)}
                                        />
                                    </Suspense>
                                    <p className={`mt-1 text-[11px] ${jsonError ? "text-red-600" : "text-gray-400"}`}>
                                        {jsonError
                                            ? `Invalid JSON: ${jsonError}`
                                            : jsonTab === "query"
                                              ? 'e.g. { "page": 1, "status": "active" } — appended to the URL'
                                              : jsonTab === "headers"
                                                ? 'e.g. { "Accept": "application/json" } — values must be strings'
                                                : "Any JSON value, sent as application/json"}
                                    </p>
                                </>
                            )}
                        </div>

                        <div className="w-48">
                            <label className={labelCls}>Timeout (seconds)</label>
                            <input
                                type="number"
                                min={1}
                                max={120}
                                className={inputCls}
                                value={form.timeoutSec}
                                onChange={(e) => set("timeoutSec", Math.min(120, Math.max(1, Number(e.target.value) || 30)))}
                            />
                        </div>
                    </Section>
                ) : (
                    <Section title="Cleanup">
                        <div className="grid gap-3 sm:grid-cols-2">
                            <div>
                                <label className={labelCls}>
                                    Bucket <span className="text-red-500">*</span>
                                </label>
                                <select className={inputCls} value={form.bucketId} onChange={(e) => setForm((f) => ({ ...f, bucketId: e.target.value, prefix: "" }))}>
                                    <option value="">Choose a bucket…</option>
                                    {buckets.map((b) => (
                                        <option key={b.publicId} value={b.publicId}>
                                            {b.name} ({b.bucketName}){b.isActive ? "" : " — disabled"}
                                        </option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label className={labelCls}>Delete files older than</label>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="number"
                                        min={0}
                                        className={`${baseInput} w-24`}
                                        value={form.olderThanDays}
                                        onChange={(e) => set("olderThanDays", Math.max(0, Number(e.target.value) || 0))}
                                    />
                                    <span className="text-sm text-gray-600">days</span>
                                </div>
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                    {DAY_CHIPS.map((d) => (
                                        <button
                                            key={d}
                                            type="button"
                                            onClick={() => set("olderThanDays", d)}
                                            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                                form.olderThanDays === d ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                                            }`}
                                        >
                                            {d}d
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>

                        {form.bucketId && (
                            <FolderPicker bucketId={form.bucketId} value={form.prefix} onChange={(p) => set("prefix", p)} />
                        )}

                        <label className="flex items-center gap-2 text-sm text-gray-700">
                            <input type="checkbox" checked={form.recursive} onChange={(e) => set("recursive", e.target.checked)} />
                            Include files in sub-folders
                        </label>
                        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                            Files are judged by their <strong>last-modified</strong> date. Files inside locked folders are always skipped. Use
                            “Dry run” on the task page to see exactly what would be deleted before it runs.
                        </p>
                    </Section>
                )}

                <Section title="Schedule">
                    <ScheduleBuilder value={schedule} onChange={setSchedule} />
                </Section>

                <div className="flex justify-end gap-2 pb-8">
                    <button
                        onClick={() => navigate(-1)}
                        className="rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                    >
                        Cancel
                    </button>
                    <button
                        onClick={save}
                        disabled={saving}
                        className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
                    >
                        {saving ? <Spinner size="sm" /> : <Save size={15} />}
                        {editing ? "Save changes" : "Create task"}
                    </button>
                </div>
            </div>
        </>
    );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
            <h2 className="mb-4 text-sm font-semibold text-gray-900">{title}</h2>
            <div className="space-y-4">{children}</div>
        </section>
    );
}

function TypeCard({
    active,
    onClick,
    icon: Icon,
    title,
    text,
}: {
    active: boolean;
    onClick: () => void;
    icon: typeof Globe;
    title: string;
    text: string;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`flex gap-3 rounded-xl border p-3 text-left transition-colors ${
                active ? "border-indigo-300 bg-indigo-50/70 ring-1 ring-indigo-200" : "border-gray-200 hover:bg-gray-50"
            }`}
        >
            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${active ? "bg-indigo-600 text-white" : "bg-gray-100 text-gray-500"}`}>
                <Icon size={17} />
            </div>
            <div>
                <p className="text-sm font-semibold text-gray-900">{title}</p>
                <p className="mt-0.5 text-xs text-gray-500">{text}</p>
            </div>
        </button>
    );
}

/** Browse a bucket's folders (or type a path) to pick the folder to clean. */
function FolderPicker({ bucketId, value, onChange }: { bucketId: string; value: string; onChange: (prefix: string) => void }) {
    const [folders, setFolders] = useState<StorageListEntry[]>([]);
    const [loading, setLoading] = useState(false);
    const clean = value.split("/").map((s) => s.trim()).filter(Boolean).join("/");
    const crumbs = clean ? clean.split("/") : [];

    useEffect(() => {
        let cancelled = false;
        const t = setTimeout(async () => {
            setLoading(true);
            try {
                const qp = new URLSearchParams({ source: "live", limit: "1000" });
                if (clean) qp.set("prefix", clean);
                const res = await api<StorageListResult>(`/admin/storage/buckets/${bucketId}/objects?${qp.toString()}`);
                if (!cancelled) setFolders(res.entries.filter((e) => e.type === "folder"));
            } catch {
                if (!cancelled) setFolders([]);
            } finally {
                if (!cancelled) setLoading(false);
            }
        }, 250);
        return () => {
            cancelled = true;
            clearTimeout(t);
        };
    }, [bucketId, clean]);

    return (
        <div>
            <label className={labelCls}>
                Folder <span className="font-normal text-gray-400">blank = the whole bucket</span>
            </label>
            <input className={`${inputCls} font-mono`} value={value} onChange={(e) => onChange(e.target.value)} placeholder="(whole bucket)" />
            <div className="mt-2 rounded-xl border border-gray-200">
                <div className="flex items-center gap-1 border-b border-gray-100 px-2 py-1.5 text-xs text-gray-600">
                    <button type="button" onClick={() => onChange(crumbs.slice(0, -1).join("/"))} disabled={!clean} className="rounded p-1 hover:bg-gray-100 disabled:opacity-40" title="Up">
                        <CornerLeftUp size={13} />
                    </button>
                    <button type="button" onClick={() => onChange("")} className="rounded px-1.5 py-0.5 font-medium hover:bg-gray-100">
                        root
                    </button>
                    {crumbs.map((seg, i) => (
                        <span key={i} className="flex items-center gap-1">
                            <ChevronRight size={12} className="text-gray-300" />
                            <button type="button" onClick={() => onChange(crumbs.slice(0, i + 1).join("/"))} className="rounded px-1.5 py-0.5 hover:bg-gray-100">
                                {seg}
                            </button>
                        </span>
                    ))}
                </div>
                <ul className="max-h-44 overflow-y-auto py-1">
                    {loading ? (
                        <li className="flex justify-center py-4">
                            <Spinner size="sm" />
                        </li>
                    ) : folders.length === 0 ? (
                        <li className="px-3 py-4 text-center text-xs text-gray-400">No sub-folders here.</li>
                    ) : (
                        folders.map((f) => (
                            <li key={f.key}>
                                <button
                                    type="button"
                                    onClick={() => onChange(f.key.replace(/\/+$/, ""))}
                                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm text-gray-700 hover:bg-gray-50"
                                >
                                    <Folder size={14} className="text-indigo-400" />
                                    {f.name}
                                </button>
                            </li>
                        ))
                    )}
                </ul>
            </div>
        </div>
    );
}
