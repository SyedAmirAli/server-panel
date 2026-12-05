import { useEffect, useMemo, useState } from "react";
import { CalendarClock, CheckCircle2, AlertTriangle } from "lucide-react";
import type { SchedulePreview } from "@appszone/shared";
import { api } from "@/lib/api";
import {
    MINUTE_STEPS,
    WEEKDAYS,
    allTimeZones,
    formatInZone,
    toSchedulePayload,
    type ScheduleMode,
    type ScheduleState,
} from "@/lib/schedule";
import { Spinner } from "@/components/ui/Spinner";

const inputCls =
    "h-9 rounded-lg border border-gray-200 bg-white px-3 text-sm placeholder-gray-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100";

const MODES: { value: ScheduleMode; label: string }[] = [
    { value: "minutes", label: "Every few minutes" },
    { value: "hourly", label: "Hourly" },
    { value: "daily", label: "Daily" },
    { value: "weekly", label: "Weekly" },
    { value: "monthly", label: "Monthly" },
    { value: "once", label: "Once (date & time)" },
    { value: "custom", label: "Custom cron" },
];

/** Calendar-style schedule picker with a live "next runs" preview from the API. */
export function ScheduleBuilder({ value, onChange }: { value: ScheduleState; onChange: (next: ScheduleState) => void }) {
    const set = <K extends keyof ScheduleState>(k: K, v: ScheduleState[K]) => onChange({ ...value, [k]: v });
    const zones = useMemo(allTimeZones, []);
    const payload = toSchedulePayload(value);
    const payloadKey = JSON.stringify(payload);

    const [preview, setPreview] = useState<SchedulePreview | null>(null);
    const [checking, setChecking] = useState(false);

    useEffect(() => {
        let cancelled = false;
        const t = setTimeout(async () => {
            setChecking(true);
            try {
                const res = await api<SchedulePreview>("/admin/scheduled-tasks/preview-schedule", {
                    method: "POST",
                    body: JSON.parse(payloadKey),
                });
                if (!cancelled) setPreview(res);
            } catch (err) {
                if (!cancelled) setPreview({ valid: false, error: err instanceof Error ? err.message : "Could not check", nextRuns: [] });
            } finally {
                if (!cancelled) setChecking(false);
            }
        }, 400);
        return () => {
            cancelled = true;
            clearTimeout(t);
        };
    }, [payloadKey]);

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap gap-1.5">
                {MODES.map((m) => (
                    <button
                        key={m.value}
                        type="button"
                        onClick={() => onChange({ ...value, mode: m.value, cron: m.value === "custom" ? payload.cronExpression ?? value.cron : value.cron })}
                        className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
                            value.mode === m.value
                                ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                                : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                        }`}
                    >
                        {m.label}
                    </button>
                ))}
            </div>

            <div className="flex flex-wrap items-end gap-3 rounded-xl border border-gray-100 bg-gray-50/60 p-3 text-sm text-gray-700">
                {value.mode === "minutes" && (
                    <label className="flex items-center gap-2">
                        Every
                        <select className={inputCls} value={value.everyMinutes} onChange={(e) => set("everyMinutes", Number(e.target.value))}>
                            {MINUTE_STEPS.map((n) => (
                                <option key={n} value={n}>
                                    {n}
                                </option>
                            ))}
                        </select>
                        minute(s)
                    </label>
                )}

                {value.mode === "hourly" && (
                    <label className="flex items-center gap-2">
                        Every hour at minute
                        <input
                            type="number"
                            min={0}
                            max={59}
                            className={`${inputCls} w-20`}
                            value={value.minute}
                            onChange={(e) => set("minute", Math.min(59, Math.max(0, Number(e.target.value) || 0)))}
                        />
                    </label>
                )}

                {value.mode === "weekly" && (
                    <div>
                        <p className="mb-1.5 text-xs font-medium text-gray-500">On</p>
                        <div className="flex gap-1">
                            {WEEKDAYS.map((d, i) => {
                                const on = value.weekdays.includes(i);
                                return (
                                    <button
                                        key={d}
                                        type="button"
                                        onClick={() =>
                                            set("weekdays", on ? value.weekdays.filter((x) => x !== i) : [...value.weekdays, i])
                                        }
                                        className={`h-9 w-11 rounded-lg border text-xs font-semibold ${
                                            on ? "border-indigo-400 bg-indigo-600 text-white" : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50"
                                        }`}
                                    >
                                        {d}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {value.mode === "monthly" && (
                    <label className="flex items-center gap-2">
                        On day
                        <select className={inputCls} value={value.monthDay} onChange={(e) => set("monthDay", Number(e.target.value))}>
                            {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                                <option key={d} value={d}>
                                    {d}
                                </option>
                            ))}
                        </select>
                        <span className="text-xs text-gray-400">(months without that day are skipped)</span>
                    </label>
                )}

                {(value.mode === "daily" || value.mode === "weekly" || value.mode === "monthly") && (
                    <label className="flex items-center gap-2">
                        At
                        <input type="time" className={inputCls} value={value.time} onChange={(e) => set("time", e.target.value)} />
                    </label>
                )}

                {value.mode === "once" && (
                    <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-gray-500">Run at (your browser’s local time)</span>
                        <input type="datetime-local" className={inputCls} value={value.runAt} onChange={(e) => set("runAt", e.target.value)} />
                    </label>
                )}

                {value.mode === "custom" && (
                    <label className="flex min-w-[260px] flex-1 flex-col gap-1">
                        <span className="text-xs font-medium text-gray-500">
                            Cron expression — <code>minute hour day-of-month month day-of-week</code>
                        </span>
                        <input className={`${inputCls} font-mono`} value={value.cron} onChange={(e) => set("cron", e.target.value)} placeholder="0 3 * * *" />
                    </label>
                )}

                {value.mode !== "once" && value.mode !== "minutes" && (
                    <label className="flex flex-col gap-1">
                        <span className="text-xs font-medium text-gray-500">Time zone</span>
                        <select className={`${inputCls} max-w-[240px]`} value={value.timezone} onChange={(e) => set("timezone", e.target.value)}>
                            {zones.map((z) => (
                                <option key={z} value={z}>
                                    {z}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
            </div>

            <div
                className={`rounded-xl border px-3 py-2.5 text-sm ${
                    preview && !preview.valid ? "border-amber-200 bg-amber-50 text-amber-800" : "border-emerald-100 bg-emerald-50/60 text-emerald-900"
                }`}
            >
                <div className="flex items-center gap-2 font-medium">
                    {checking ? (
                        <Spinner size="sm" />
                    ) : preview && !preview.valid ? (
                        <AlertTriangle size={14} />
                    ) : (
                        <CheckCircle2 size={14} className="text-emerald-600" />
                    )}
                    {preview && !preview.valid ? preview.error : "Next runs"}
                    {payload.cronExpression && (
                        <code className="ml-auto rounded bg-white/70 px-1.5 py-0.5 font-mono text-xs text-gray-600">{payload.cronExpression}</code>
                    )}
                </div>
                {preview?.valid && (
                    <ul className="mt-1.5 space-y-0.5 pl-6 text-xs text-gray-600">
                        {preview.nextRuns.map((r) => (
                            <li key={r} className="flex items-center gap-1.5">
                                <CalendarClock size={11} className="text-gray-400" />
                                {formatInZone(r, value.mode === "once" ? undefined : value.timezone)}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
