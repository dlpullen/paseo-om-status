const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/**
 * Pure JavaScript Uint8Array -> base64 encoder with no DOM or Node Buffer globals.
 * Works identically on web, desktop, Android (Hermes), and iOS.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const len = bytes.byteLength;
  if (len === 0) return "";

  const chunks: string[] = [];
  const blockSize = 16_383; // multiple of 3 for zero mid-stream padding

  for (let start = 0; start < len; start += blockSize) {
    const end = Math.min(start + blockSize, len);
    let out = "";
    let i = start;

    for (; i + 2 < end; i += 3) {
      const triple = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
      out +=
        ALPHABET[(triple >>> 18) & 0x3f]! +
        ALPHABET[(triple >>> 12) & 0x3f]! +
        ALPHABET[(triple >>> 6) & 0x3f]! +
        ALPHABET[triple & 0x3f]!;
    }

    const remaining = end - i;
    if (remaining === 1) {
      const a = bytes[i]!;
      out += ALPHABET[(a >>> 2) & 0x3f]! + ALPHABET[(a << 4) & 0x3f]! + "==";
    } else if (remaining === 2) {
      const a = bytes[i]!;
      const b = bytes[i + 1]!;
      const pair = (a << 8) | b;
      out +=
        ALPHABET[(pair >>> 10) & 0x3f]! +
        ALPHABET[(pair >>> 4) & 0x3f]! +
        ALPHABET[(pair << 2) & 0x3f]! +
        "=";
    }

    chunks.push(out);
  }

  return chunks.join("");
}
