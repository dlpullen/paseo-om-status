import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { uint8ArrayToBase64 } from "../client/base64.ts";

test("uint8ArrayToBase64 matches Buffer base64 across edge lengths and 1 MiB payloads", () => {
  const sizes = [0, 1, 2, 3, 4, 5, 16_382, 16_383, 16_384, 65_537, 1024 * 1024];
  for (const size of sizes) {
    const buf = randomBytes(size);
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    assert.equal(uint8ArrayToBase64(bytes), buf.toString("base64"), `mismatch at size ${size}`);
  }
});
