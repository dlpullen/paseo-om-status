import type { Entry } from "pi-observational-memory/src/session-ledger/index.ts";
import { MAX_CONTENT, PAGE_SIZE } from "../shared/wire.ts";

// /om:view also writes to the clipboard. Read the same ledger as /om:status
// instead, and never forward source messages, entry IDs, or unknown fields.
export async function memoryPage(path: string, entries: Entry[]) {
  const match =
    /^\/memory\/(observations|reflections)\/(recorded|active|visible)\/(?:(\d{1,6})|([a-f0-9]{12})\/(\d{1,9}))$/.exec(
      path,
    );
  if (!match) return null;
  const [, collection, scope, page, memoryId, start] = match;
  if (collection === "reflections" && scope === "active") return null;

  const { foldLedger, visibleProjection } =
    await import("pi-observational-memory/src/session-ledger/index.ts");
  const ledger = foldLedger(entries);
  const records = scope === "visible" ? visibleProjection(entries) : ledger;
  const source =
    collection === "reflections"
      ? records.reflections
      : scope === "active"
        ? ledger.activeObservations
        : records.observations;
  const offset = Number(start ?? 0);
  let selected;
  if (memoryId) {
    // Follow the ID, not a page position that can shift when new records arrive.
    const record = source.find((item) => item.id === memoryId);
    if (
      !record ||
      offset >= record.content.length ||
      /[\uDC00-\uDFFF]/.test(record.content[offset])
    )
      return null;
    selected = [record];
  } else {
    const end = Math.max(0, source.length - Number(page) * PAGE_SIZE);
    selected = source.slice(Math.max(0, end - PAGE_SIZE), end).reverse();
  }
  const items = selected.map((record) => {
    const { id, content, tokenCount } = record;
    const base = {
      id,
      content: content
        .slice(offset, offset + MAX_CONTENT)
        .replace(/[\uD800-\uDBFF]$/, ""),
      clipped: content.length > offset + MAX_CONTENT,
      tokenCount,
    };
    return "relevance" in record
      ? {
          ...base,
          timestamp: record.timestamp,
          relevance: record.relevance,
          dropped: ledger.droppedObservationIds.has(id),
        }
      : { ...base, supportCount: record.supportingObservationIds.length };
  });
  return { total: source.length, items };
}
