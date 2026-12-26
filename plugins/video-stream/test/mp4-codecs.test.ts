import assert from "node:assert/strict";
import test from "node:test";
import { parseFmp4Playlist } from "../server/m3u8.ts";
import { extractMp4MimeCodec } from "../server/mp4-codecs.ts";

function box(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  const size = out.length;
  out[0] = (size >>> 24) & 0xff;
  out[1] = (size >>> 16) & 0xff;
  out[2] = (size >>> 8) & 0xff;
  out[3] = size & 0xff;
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(payload, 8);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

test("extractMp4MimeCodec extracts exact avcC profile/compat/level and AAC-LC from init.mp4 boxes", () => {
  const avcC = box("avcC", new Uint8Array([1, 0x64, 0x00, 0x28, 0xff]));
  const avc1 = box("avc1", concat(new Uint8Array(78), avcC));

  // Minimal esds: 4-byte FullBox header, tag 0x03 (len 21), ES_ID(2)+flags(1=0),
  // tag 0x04 (len 16), objType 0x40 + 12 bytes, tag 0x05 (len 2), AudioSpecificConfig (AOT=2 -> 0x11)
  const esdsPayload = new Uint8Array([
    0, 0, 0, 0,
    0x03, 22, 0x00, 0x01, 0x00,
    0x04, 17, 0x40, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0x05, 2, 0x11, 0x90,
  ]);
  const esds = box("esds", esdsPayload);
  const mp4a = box("mp4a", concat(new Uint8Array(28), esds));

  const stsd = box("stsd", concat(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 2]), avc1, mp4a));
  const init = box("moov", box("trak", box("mdia", box("minf", box("stbl", stsd)))));

  assert.equal(
    extractMp4MimeCodec(init, true),
    'video/mp4; codecs="avc1.640028, mp4a.40.2"',
  );
});

test("extractMp4MimeCodec omits audio codec for video-only streams", () => {
  const avcC = box("avcC", new Uint8Array([1, 0x42, 0xe0, 0x1e, 0xff]));
  const avc1 = box("avc1", concat(new Uint8Array(78), avcC));
  const stsd = box("stsd", concat(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]), avc1));
  const init = box("moov", box("trak", box("mdia", box("minf", box("stbl", stsd)))));

  assert.equal(extractMp4MimeCodec(init, false), 'video/mp4; codecs="avc1.42e01e"');
});

test("parseFmp4Playlist parses init URI, segment list, and cumulative start times", () => {
  const m3u8 = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    '#EXT-X-MAP:URI="init.mp4"',
    "#EXTINF:3.500000,",
    "seg_00000.m4s",
    "#EXTINF:4.250000,",
    "seg_00001.m4s",
    "#EXT-X-ENDLIST",
  ].join("\n");

  const parsed = parseFmp4Playlist(m3u8);
  assert.equal(parsed.initFilename, "init.mp4");
  assert.equal(parsed.segments.length, 2);
  assert.equal(parsed.segments[0]?.start, 0);
  assert.equal(parsed.segments[0]?.duration, 3.5);
  assert.equal(parsed.segments[1]?.start, 3.5);
  assert.equal(parsed.segments[1]?.duration, 4.25);
  assert.equal(parsed.totalDuration, 7.75);
});
