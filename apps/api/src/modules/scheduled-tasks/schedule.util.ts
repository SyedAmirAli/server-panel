import { CronTime } from "cron";
import type { SchedulePreview, ScheduleType } from "@appszone/shared";

/** Shortest gap allowed between two runs of a user-defined task. */
export const MIN_INTERVAL_MS = 60_000;

export function isValidTimeZone(tz: string): boolean {
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
    } catch {
        return false;
    }
}

/**
 * Validate a schedule and list its next fire times. Never throws: an invalid
 * schedule comes back as `{ valid: false, error }` so the UI can show why.
 */
export function previewSchedule(
    input: { scheduleType: ScheduleType; cronExpression?: string | null; runAt?: string | Date | null; timezone?: string | null },
    count = 5
): SchedulePreview {
    const timezone = input.timezone || "UTC";
    if (!isValidTimeZone(timezone)) return { valid: false, error: `Unknown time zone "${timezone}"`, nextRuns: [] };

    if (input.scheduleType === "once") {
        if (!input.runAt) return { valid: false, error: "Pick a date and time to run at", nextRuns: [] };
        const at = new Date(input.runAt);
        if (Number.isNaN(at.getTime())) return { valid: false, error: "Invalid date", nextRuns: [] };
        if (at.getTime() <= Date.now()) return { valid: false, error: "That time is in the past", nextRuns: [] };
        return { valid: true, error: null, nextRuns: [at.toISOString()] };
    }

    const expr = (input.cronExpression ?? "").trim();
    if (!expr) return { valid: false, error: "A cron expression is required", nextRuns: [] };
    const fields = expr.split(/\s+/).length;
    if (fields !== 5 && fields !== 6) {
        return { valid: false, error: "Use 5 fields (minute hour day month weekday), or 6 with seconds first", nextRuns: [] };
    }
    try {
        const time = new CronTime(expr, timezone);
        const next = time.sendAt(Math.max(count, 2)).map((d) => d.toJSDate());
        if (next.length >= 2 && next[1].getTime() - next[0].getTime() < MIN_INTERVAL_MS) {
            return { valid: false, error: "Runs must be at least one minute apart", nextRuns: [] };
        }
        return { valid: true, error: null, nextRuns: next.slice(0, count).map((d) => d.toISOString()) };
    } catch (err) {
        return { valid: false, error: `Invalid cron expression: ${(err as Error).message}`, nextRuns: [] };
    }
}
