# Browse OM memory implementation plan

> Implement tasks against their acceptance criteria. Follow the repository's delegation and validation rules.

**Goal:** Tap either count in the OM pill and read the selected session's observations or reflections without leaving the chat.

**Architecture:** Keep polling metrics only. On explicit navigation use a separate, bounded read through the existing session-checked socket, calling OM's own ledger helpers instead of `/om:view` (which also copies to the clipboard).

**Tech Stack:** TypeScript, Pi, pi-observational-memory 3.1.4, Paseo plugin SDK, Zod, React Native, TanStack Query, Node tests.

**Spec:** [Status handoff](../../HANDOFF.md) plus the requested read-only drill-down from observation and reflection counts.

## Global constraints

Preserve the Paseo 0.17.4 floor, status-only compatibility, session isolation and zero chat/model activity. No raw messages, file reads, clipboard writes or permanent content cache. All paths below are relative to `plugins/om-status`.

---

### Task 1: Read a page of memory

**Files:** `shared/{status,memory,wire}.ts` (RPC and bounds), `pi/{index,memory}.ts` (branch projection), `server/bridge.ts` and `index.server.ts` (checked dispatch), `test/{pi-rpc.test.ts,seed-memory.ts}` (live fixture).

- [x] Seed disposable Pi with seven recorded observations, one drop, and a reflection. Extend the RPC test with `assert.equal(active.items[0].content, "Keep the blue theme")` and `assert.equal(active.total, 6)` for active records. Run `npm test` to see the missing endpoint fail.
- [x] Define `readMemory` with target plus `revision`, `collection` (observations/reflections), `scope` (active observations, recorded or visible), and zero-based `page`. Return the session identity, total, and up to five newest-first display records, or unavailable/inapplicable. Use `foldLedger(entries)` for recorded and active, `visibleProjection(entries)` for the last compaction. Whitelist display fields and mark clipped text.
- [x] Share the existing pre/post agent and socket checks, require the requested revision, and reject malformed requests. Verify `npm test` covers changed identities, empty pages, drops, metadata and unchanged Pi events.

### Task 2: Navigate from status and verify

**Files:** `client/status-popover.tsx` (navigation), `client/memory-browser.tsx` (query and page), `test/paseo-smoke.{sh,mjs}` (isolated UI and RPC verification), `README.md`, `OVERVIEW.md`, `docs/paseo-0.17.4-compatibility.md` (permissions and controls).

- [x] Extend the web smoke flow with `await page.getByRole('button', { name: 'Browse observations' }).click()` and `await page.getByText('Keep the blue theme', { exact: true }).waitFor()`; check Back and reflections as well. Verify these controls are missing before implementation.
- [x] Mount `MemoryBrowser` only on selection, keyed by session and revision. Use `useRpc(readMemory)` with an uncached-on-unmount query. Add scope, pagination, Back, empty and retry states. Preserve the existing status summary.
- [x] Document explicit content reads, update instructions for both components and verify with `npm run typecheck`, `npm test`, `npm pack --dry-run --json` and `bash test/paseo-smoke.sh` with browser variables set. Confirm no chat changes at both widths.

### Task 3: Read an individual memory

**Files:** `shared/memory.ts`, `server/bridge.ts`, `pi/memory.ts`, `client/memory-browser.tsx`, `test/{seed-memory.ts,pi-rpc.test.ts,paseo-smoke.mjs}`, `README.md`, `OVERVIEW.md`.

- [x] Seed a long observation and test `await browse("/memory/observations/active/000000000002/1799")` at a surrogate boundary. Verify `npm test` fails before adding the route.
- [x] Extend `readMemory` with optional `detail: { id, offset }`. Resolve only within the requested projection, keep the session and byte limits, and reject missing IDs, invalid offsets and mismatched replies. Test exact reconstruction without source messages.
- [x] Make previews pressable, preserve list state and show selectable text with token counts. Use `useInfiniteQuery` only for clipped content. Run `npm run typecheck`, `npm test` and `bash test/paseo-smoke.sh` to check both widths, long content, back navigation and unchanged chat. Update docs and screenshots.

Verified on Paseo 0.17.4 with synthetic records: [desktop](../screenshots/observations-1400.png) and [compact](../screenshots/observations-390.png). Detail view: [desktop](../screenshots/observation-detail-1400.png) and [compact](../screenshots/observation-detail-390.png).
