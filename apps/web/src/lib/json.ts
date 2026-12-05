/** Parse editor text: blank → undefined, else the JSON value or an error message. */
export function parseJsonText(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
    if (!text.trim()) return { ok: true, value: undefined };
    try {
        return { ok: true, value: JSON.parse(text) };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Invalid JSON" };
    }
}
