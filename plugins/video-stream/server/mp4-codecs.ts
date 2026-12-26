const CONTAINER_BOXES = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

function readFourCC(buf: Uint8Array, offset: number): string {
  return String.fromCharCode(
    buf[offset] ?? 0,
    buf[offset + 1] ?? 0,
    buf[offset + 2] ?? 0,
    buf[offset + 3] ?? 0,
  );
}

function readUint32BE(buf: Uint8Array, offset: number): number {
  return (
    ((buf[offset] ?? 0) * 0x1000000) +
    (((buf[offset + 1] ?? 0) << 16) | ((buf[offset + 2] ?? 0) << 8) | (buf[offset + 3] ?? 0))
  );
}

function toHex2(value: number): string {
  return value.toString(16).padStart(2, "0");
}

function parseDescriptorLength(buf: Uint8Array, offset: number, end: number): { length: number; next: number } | null {
  let length = 0;
  let pos = offset;
  for (let i = 0; i < 4 && pos < end; i += 1) {
    const byte = buf[pos]!;
    pos += 1;
    length = (length << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) {
      return { length, next: pos };
    }
  }
  return null;
}

function parseEsdsCodec(buf: Uint8Array, start: number, end: number): string | null {
  // esds is a FullBox: 4 bytes version + flags
  let pos = start + 4;
  if (pos >= end) return null;

  let objectTypeIndication: number | null = null;
  let audioObjectType: number | null = null;

  while (pos + 2 <= end) {
    const tag = buf[pos]!;
    pos += 1;
    const parsed = parseDescriptorLength(buf, pos, end);
    if (!parsed) break;
    const { length, next } = parsed;
    const payloadEnd = Math.min(end, next + length);

    if (tag === 0x03) {
      // ES_Descriptor: 2 bytes ES_ID + 1 byte flags
      if (next + 3 > payloadEnd) break;
      const flags = buf[next + 2]!;
      let inner = next + 3;
      if (flags & 0x80) inner += 2; // streamDependenceFlag
      if (flags & 0x40) {
        // URL_Flag
        if (inner >= payloadEnd) break;
        inner += 1 + buf[inner]!;
      }
      if (flags & 0x20) inner += 2; // OCRstreamFlag
      pos = inner;
      continue;
    }

    if (tag === 0x04) {
      // DecoderConfigDescriptor: 1 byte objectTypeIndication + 12 bytes metadata
      if (next + 13 > payloadEnd) break;
      objectTypeIndication = buf[next]!;
      pos = next + 13;
      continue;
    }

    if (tag === 0x05) {
      // DecoderSpecificInfo: top 5 bits are audioObjectType (for MPEG-4 audio)
      if (next < payloadEnd) {
        const rawAot = (buf[next]! >> 3) & 0x1f;
        if (rawAot > 0) {
          audioObjectType = rawAot;
        }
      }
      break;
    }

    pos = payloadEnd;
  }

  if (objectTypeIndication === null) return null;
  if (objectTypeIndication === 0x40) {
    return `mp4a.40.${audioObjectType ?? 2}`;
  }
  return `mp4a.${objectTypeIndication.toString(16)}`;
}

/**
 * Inspects an fMP4 initialization segment (init.mp4) and extracts exact RFC 6381
 * codec strings for Media Source Extensions (e.g. `video/mp4; codecs="avc1.640028, mp4a.40.2"`).
 */
export function extractMp4MimeCodec(initBytes: Uint8Array, hasAudioHint: boolean): string {
  let videoCodec: string | null = null;
  let audioCodec: string | null = null;
  let sawMp4a = false;

  function walkBoxes(start: number, end: number) {
    let pos = start;
    while (pos + 8 <= end) {
      let size = readUint32BE(buf, pos);
      const type = readFourCC(buf, pos + 4);
      let headerSize = 8;

      if (size === 1) {
        if (pos + 16 > end) break;
        const hi = readUint32BE(buf, pos + 8);
        const lo = readUint32BE(buf, pos + 12);
        size = hi * 0x100000000 + lo;
        headerSize = 16;
      } else if (size === 0) {
        size = end - pos;
      }

      if (size < headerSize || pos + size > end) break;
      const payloadStart = pos + headerSize;
      const payloadEnd = pos + size;

      if (CONTAINER_BOXES.has(type)) {
        walkBoxes(payloadStart, payloadEnd);
      } else if (type === "stsd") {
        // FullBox (4) + entry_count (4)
        if (payloadStart + 8 <= payloadEnd) {
          walkBoxes(payloadStart + 8, payloadEnd);
        }
      } else if (type === "avc1" || type === "avc3") {
        // VisualSampleEntry fixed header is 78 bytes before child boxes
        if (payloadStart + 78 <= payloadEnd) {
          walkBoxes(payloadStart + 78, payloadEnd);
        }
      } else if (type === "avcC") {
        if (!videoCodec && payloadStart + 4 <= payloadEnd) {
          const profile = buf[payloadStart + 1]!;
          const compat = buf[payloadStart + 2]!;
          const level = buf[payloadStart + 3]!;
          videoCodec = `avc1.${toHex2(profile)}${toHex2(compat)}${toHex2(level)}`;
        }
      } else if (type === "mp4a") {
        sawMp4a = true;
        // AudioSampleEntry fixed header is 28 bytes before child boxes
        if (payloadStart + 28 <= payloadEnd) {
          walkBoxes(payloadStart + 28, payloadEnd);
        }
      } else if (type === "esds") {
        if (!audioCodec) {
          const parsed = parseEsdsCodec(buf, payloadStart, payloadEnd);
          if (parsed) audioCodec = parsed;
        }
      }

      pos = payloadEnd;
    }
  }

  const buf = initBytes;
  walkBoxes(0, buf.byteLength);

  const codecs: string[] = [];
  codecs.push(videoCodec ?? "avc1.640028");
  if (audioCodec) {
    codecs.push(audioCodec);
  } else if (sawMp4a || hasAudioHint) {
    codecs.push("mp4a.40.2");
  }

  return `video/mp4; codecs="${codecs.join(", ")}"`;
}
