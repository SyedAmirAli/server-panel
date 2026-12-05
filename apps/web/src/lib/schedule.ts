import type { ScheduleType, ScheduledTaskView } from "@appszone/shared";

/** The friendly schedule picker's modes. Everything but "once" compiles to a cron expression. */
export type ScheduleMode = "minutes" | "hourly" | "daily" | "weekly" | "monthly" | "once" | "custom";

export interface ScheduleState {
    mode: ScheduleMode;
    everyMinutes: number; // minutes
    minute: number; // hourly
    time: string; // "HH:MM" — daily / weekly / monthly
    weekdays: number[]; // 0 = Sunday … 6 = Saturday
    monthDay: number; // 1–31
    runAt: string; // datetime-local value "YYYY-MM-DDTHH:MM" — once
    cron: string; // custom
    timezone: string;
}

export const MINUTE_STEPS = [1, 2, 5, 10, 15, 20, 30];
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function browserTimeZone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
        return "UTC";
    }
}

export function defaultSchedule(): ScheduleState {
    return {
        mode: "daily",
        everyMinutes: 5,
        minute: 0,
        time: "03:00",
        weekdays: [1],
        monthDay: 1,
        runAt: "",
        cron: "0 3 * * *",
        timezone: browserTimeZone(),
    };
}

const pad = (n: number) => String(n).padStart(2, "0");

function splitTime(time: string): { h: number; m: number } {
    const [h, m] = time.split(":").map((x) => Number(x) || 0);
    return { h: Math.min(23, Math.max(0, h)), m: Math.min(59, Math.max(0, m)) };
}

/** Turn the picker state into what the API stores. */
export function toSchedulePayload(s: ScheduleState): {
    scheduleType: ScheduleType;
    cronExpression?: string;
    runAt?: string;
    timezone: string;
} {
    if (s.mode === "once") {
        // datetime-local is wall-clock time in the browser's zone; send it as an instant.
        return { scheduleType: "once", runAt: s.runAt ? new Date(s.runAt).toISOString() : undefined, timezone: s.timezone };
    }
    const { h, m } = splitTime(s.time);
    let cron: string;
    switch (s.mode) {
        case "minutes":
            cron = s.everyMinutes === 1 ? "* * * * *" : `*/${s.everyMinutes} * * * *`;
            break;
        case "hourly":
            cron = `${s.minute} * * * *`;
            break;
        case "daily":
            cron = `${m} ${h} * * *`;
            break;
        case "weekly":
            cron = `${m} ${h} * * ${[...s.weekdays].sort((a, b) => a - b).join(",") || "1"}`;
            break;
        case "monthly":
            cron = `${m} ${h} ${s.monthDay} * *`;
            break;
        default:
            cron = s.cron.trim();
    }
    return { scheduleType: "cron", cronExpression: cron, timezone: s.timezone };
}

const NUM = "(\\d{1,2})";

/** Rebuild picker state from a stored task; falls back to "custom" for anything else. */
export function fromTask(task: Pick<ScheduledTaskView, "scheduleType" | "cronExpression" | "runAt" | "timezone">): ScheduleState {
    const base = { ...defaultSchedule(), timezone: task.timezone || "UTC" };
    if (task.scheduleType === "once") {
        const d = task.runAt ? new Date(task.runAt) : null;
        const local = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : "";
        return { ...base, mode: "once", runAt: local };
    }
    const cron = (task.cronExpression ?? "").trim().replace(/\s+/g, " ");
    base.cron = cron;
    let m: RegExpMatchArray | null;
    if (cron === "* * * * *") return { ...base, mode: "minutes", everyMinutes: 1 };
    if ((m = cron.match(/^\*\/(\d{1,2}) \* \* \* \*$/)) && MINUTE_STEPS.includes(Number(m[1]))) {
        return { ...base, mode: "minutes", everyMinutes: Number(m[1]) };
    }
    if ((m = cron.match(new RegExp(`^${NUM} \\* \\* \\* \\*$`)))) return { ...base, mode: "hourly", minute: Number(m[1]) };
    if ((m = cron.match(new RegExp(`^${NUM} ${NUM} \\* \\* \\*$`)))) {
        return { ...base, mode: "daily", time: `${pad(Number(m[2]))}:${pad(Number(m[1]))}` };
    }
    if ((m = cron.match(new RegExp(`^${NUM} ${NUM} \\* \\* ([0-6](?:,[0-6])*)$`)))) {
        return { ...base, mode: "weekly", time: `${pad(Number(m[2]))}:${pad(Number(m[1]))}`, weekdays: m[3].split(",").map(Number) };
    }
    if ((m = cron.match(new RegExp(`^${NUM} ${NUM} ${NUM} \\* \\*$`)))) {
        return { ...base, mode: "monthly", time: `${pad(Number(m[2]))}:${pad(Number(m[1]))}`, monthDay: Number(m[3]) };
    }
    return { ...base, mode: "custom" };
}

function ordinal(n: number): string {
    const s = ["th", "st", "nd", "rd"];
    const v = n % 100;
    return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

/** Plain-English description of a stored schedule, for lists. */
export function describeSchedule(task: Pick<ScheduledTaskView, "scheduleType" | "cronExpression" | "runAt" | "timezone">): string {
    if (task.scheduleType === "once") {
        return task.runAt ? `Once on ${formatInZone(task.runAt, task.timezone)}` : "Once";
    }
    const s = fromTask(task);
    const tz = task.timezone && task.timezone !== "UTC" ? ` (${task.timezone})` : " (UTC)";
    switch (s.mode) {
        case "minutes":
            return s.everyMinutes === 1 ? "Every minute" : `Every ${s.everyMinutes} minutes`;
        case "hourly":
            return `Every hour at :${pad(s.minute)}`;
        case "daily":
            return `Every day at ${s.time}${tz}`;
        case "weekly":
            return `Every ${s.weekdays.map((d) => WEEKDAYS[d]).join(", ")} at ${s.time}${tz}`;
        case "monthly":
            return `Monthly on the ${ordinal(s.monthDay)} at ${s.time}${tz}`;
        default:
            return `Cron: ${task.cronExpression}${tz}`;
    }
}

export function formatInZone(iso: string, timeZone?: string): string {
    try {
        return new Intl.DateTimeFormat("en-GB", {
            timeZone: timeZone || undefined,
            weekday: "short",
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
        }).format(new Date(iso));
    } catch {
        return new Date(iso).toLocaleString();
    }
}

/** "in 5 min" / "3 h ago" style relative time. */
export function relativeTime(iso: string | null): string {
    if (!iso) return "—";
    const diff = new Date(iso).getTime() - Date.now();
    const abs = Math.abs(diff);
    const units: [number, string][] = [
        [86_400_000, "d"],
        [3_600_000, "h"],
        [60_000, "min"],
        [1000, "s"],
    ];
    for (const [ms, label] of units) {
        if (abs >= ms) {
            const n = Math.round(abs / ms);
            return diff >= 0 ? `in ${n} ${label}` : `${n} ${label} ago`;
        }
    }
    return diff >= 0 ? "now" : "just now";
}

export function allTimeZones(): string[] {
    const intl = Intl as unknown as { supportedValuesOf?: (k: string) => string[] };
    const zones = intl.supportedValuesOf?.("timeZone") ?? [];
    return zones.includes("UTC") ? zones : ["UTC", ...zones];
}
