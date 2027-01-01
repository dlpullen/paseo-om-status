# Paseo OM Status

A per-agent **OM** pill in Paseo's track bar, above the composer. It opens a read-only Observational Memory snapshot and leaves Pi's separate context meter in the composer toolbar. Refreshing does not send a command to the agent or start a turn.

## Browse memory

Open **OM** and tap **Observations ›** or **Reflections ›**. Use **Older** and **Newer** to page through the current branch, **↻** to reread the page, or **‹ Status** to return to the counts.

- **Active** (default for observations) excludes dropped observations.
- **Recorded** includes dropped observations, marked **Dropped**, and is the default for reflections.
- **Visible** shows what OM included at its last compaction. This can be empty even when records exist.

The browser shows five previews per page, newest recorded first. Tap a preview to read the text OM stored, not the original chat messages. For very long entries, choose **Read more** to continue. **‹ Back** returns to the same page and filter. Observations show relevance and time; reflections show how many observations support them. Both show the estimated token count above the text. Browsing does not run `/om:view`, write to the clipboard or start a turn.

Screenshots with sample data: [desktop list](docs/screenshots/observations-1400.png) · [desktop detail](docs/screenshots/observation-detail-1400.png) · [mobile list](docs/screenshots/observations-390.png) · [mobile detail](docs/screenshots/observation-detail-390.png).

## Compatibility

Requires Paseo **0.17.4 or newer** on a Unix daemon. The companion does not pin Pi to exact versions; it was tested on **0.84.2**, **1.6.0**, **1.6.1**, and **1.12.0** with `pi-observational-memory` **3.1.4**.

## Install from GitHub

The commands below install the **status-only** v0.1.2 release. For browsing, load **both** the Paseo plugin and the Pi companion from this checkout using the local instructions below. Use the Pi profile that the daemon launches for agents.

```sh
pi install git:github.com/dlpullen/paseo-om-status@v0.1.2
paseo plugin install git:dlpullen/paseo-om-status --ref v0.1.2
```

Pi installs OM automatically as a package dependency (`>=3.1.4`). No settings edit is needed. If `pi list` shows a separate `npm:pi-observational-memory` install (including the old v0.1.0 setup), run `pi remove npm:pi-observational-memory` after installing the new companion so two copies don't load. If the standalone OM package came from Git or a local path instead, remove that source as listed by Pi. This leaves your `observational-memory` settings intact. The companion still provides the normal `/om:status` command. An older companion can still provide metrics, but not memory pages.

Check `paseo plugin ls paseo-om-status` reports `running`, then start a new Pi agent. The pill appears in the track bar above the composer. For an existing idle session, reopening the agent picks up the bridge; opening the pill itself never reopens a session.

The Paseo install requires plugins to be enabled on the daemon. Installing a plugin with a session-open hook may cause existing sessions to reopen before their next prompt; it does not interrupt an active turn.

## Try it with one disposable agent

From `plugins/om-status`, run `npm ci` if needed, then `bash test/paseo-smoke.sh --try`. It starts a separate loopback-only Paseo daemon on port 16767 with one blank Pi agent. It does not install anything into your existing Paseo daemon or Pi profile. By default it uses the locked development versions of Pi and OM; see [Verify](#verify) to use an installed Pi executable instead.

Open the printed URL and choose **OM sandbox → OM disposable agent**. Tap **OM · 0% to compaction** above the composer and use **↻** to refresh. The blank agent should stay at 0% and opening or refreshing should add nothing to the chat. To compare the values to the manual command, submit `/om:status` separately; that command can add chat rows. This sandbox has no real model credentials, so use it for status only.

Press Enter or Ctrl+C in the original terminal to stop and remove the sandbox. If the daemon machine is remote, forward port 16767 over SSH and open the printed loopback URL on your own machine.

## Install from a local checkout

Use Node.js 22.22 or newer. From the repository root on the daemon host, install both components from the **same plugin directory**. Pi does not install dependencies for local paths. If upgrading from v0.1.2, remove the old Pi companion with `pi remove git:github.com/dlpullen/paseo-om-status@v0.1.2` before loading the local copy.

```sh
cd plugins/om-status
npm ci
pi install "$PWD"
paseo plugin install "$PWD"
```

Alternatively, pass `-e /absolute/path/to/paseo-om-status/plugins/om-status/pi/index.ts` to the Pi launch wrapper instead of running `pi install`. Remove any separately installed OM package as described above. Start a new Pi agent or reopen an idle agent to pick up the bridge. After a plugin reload, already-running Pi sessions need to be reopened to get a new socket.

The pill polls only metrics over a private local socket. Opening the browser requests memory text and metadata for that page from the selected live Pi session. These records can contain private details from your conversation. The plugin does not fetch raw source messages for display, read session files, query Hindsight, or read the Pi context count. If the session has no bridge or OM changes the status output to a format the bridge cannot read, the pill shows unavailable rather than guessing. If the loaded OM registers no status command, the bridge reports the session as inapplicable. Samples expire after 30 seconds and the pill polls only while mounted.

## Verify

Run these commands from `plugins/om-status`:

```sh
npm ci
npm run typecheck
npm test
npm pack --dry-run --json
bash test/paseo-smoke.sh  # with the Paseo 0.17.4 CLI installed
```

The smoke test starts a disposable loopback daemon and two Pi agents seeded with synthetic memory. Set `PASEO_OM_SCREENSHOTS` to an output directory to save browser screenshots when running the web checks. To exercise an installed Pi instead of the 0.84.2 fixture, set `PASEO_OM_TEST_PI` to the Pi executable. Both `npm test` and the smoke test accept this override and use the checkout's OM dependency. `npm ci` uses the development lockfile; Pi's Git install resolves OM from the declared range. To regenerate the development lockfile after changing dependencies, run `npm install --package-lock=true --package-lock-only`. To also test the bundled web UI at 1400 px and 390 px, set `PASEO_OM_PLAYWRIGHT_PATH` to a local `playwright-core/index.mjs` and `PASEO_OM_CHROMIUM` to a Chromium executable. No existing daemon or Pi profile is changed.

See the [handoff](HANDOFF.md), [compatibility notes](docs/paseo-0.17.4-compatibility.md), and approved [closed](docs/mockups/closed.png) and [open](docs/mockups/open.png) mockups for design context. The content follows the mockups, with the track-bar placement and compact bottom sheet provided by stock Paseo.
