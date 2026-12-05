/**
 * RFC 9562 UUID version 7: a 48-bit Unix-millisecond timestamp followed by random bits,
 * so generated names sort by creation time.
 */
export function uuidv7(): string {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const ts = Date.now();
    for (let i = 0; i < 6; i++) {
        // `& 0xff` keeps the low byte; ToInt32 wrap-around does not affect it.
        bytes[i] = Math.floor(ts / 2 ** (8 * (5 - i))) & 0xff;
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x70; // version 7
    bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC variant
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
