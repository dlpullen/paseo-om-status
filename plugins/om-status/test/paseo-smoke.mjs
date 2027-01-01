import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createPaseoApi } from "@getpaseo/client";
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";

const path = process.env.PASEO_OM_TEST_DIR;
const port = process.env.PASEO_OM_TEST_PORT;
const manual = process.argv[2] === "--try";
assert.ok(path && port, "Run bash test/paseo-smoke.sh");
const dc = new DaemonClient({
  url: `ws://127.0.0.1:${port}/ws`,
  clientId: randomUUID(),
  clientType: "browser",
  appVersion: "0.17.4",
  localCredential: () =>
    readFileSync(`${path}/paseo/local-credential`, "utf8").trim(),
  connectTimeoutMs: 5_000,
  reconnect: { enabled: false },
});

try {
  await dc.connect();
  const pluginId = "paseo-om-status";
  const catalog = (await dc.getPluginCatalog()).find(
    ({ id }) => id === pluginId,
  );
  assert.ok(
    catalog?.clientBundle,
    "The installed client bundle is in the catalog",
  );
  const plugin = (await dc.listPlugins()).find(({ id }) => id === pluginId);
  assert.equal(plugin?.status, "running");

  const paseo = createPaseoApi(dc);
  const work = await paseo.workspaces.create({
    title: manual ? "OM sandbox" : "OM smoke",
    source: { kind: "directory", path: `${path}/work` },
  });
  const config = { provider: "pi/openai/gpt-4o-mini" };
  const first = await work.agents.create({
    config,
    title: manual ? "OM disposable agent" : "OM agent A",
  });
  const a = (await first.refresh()).agent;
  assert.ok(a.runtimeInfo?.sessionId);

  const invoke = (agent, sessionId) =>
    dc.invokePluginRpc(pluginId, "om.status", {
      agentId: agent.id,
      workspaceId: agent.workspaceId,
      sessionId,
    });
  const timeline = () =>
    first.timeline.refetch({ direction: "tail", limit: 20 });
  const before = await timeline();
  assert.ok(Array.isArray(before.entries));
  const status = await invoke(a, a.runtimeInfo.sessionId);
  assert.equal(status.kind, "ready", JSON.stringify(status));
  assert.equal(status.sessionId, a.runtimeInfo.sessionId);
  if (!manual) {
    const second = await work.agents.create({ config, title: "OM agent B" });
    const b = (await second.refresh()).agent;
    assert.ok(b.runtimeInfo?.sessionId);
    assert.notEqual(a.runtimeInfo.sessionId, b.runtimeInfo.sessionId);
    assert.equal(
      (await invoke(b, a.runtimeInfo.sessionId)).kind,
      "unavailable",
    );
    assert.equal((await invoke(b, b.runtimeInfo.sessionId)).kind, "ready");
    const browse = (agent) =>
      dc.invokePluginRpc(pluginId, "om.memory", {
        agentId: agent.id,
        workspaceId: agent.workspaceId,
        sessionId: status.sessionId,
        revision: status.revision,
        collection: "observations",
        scope: "active",
        page: 0,
      });
    assert.equal((await browse(b)).kind, "unavailable");
    const page = await browse(a);
    assert.equal(page.kind, "ready");
    assert.equal(page.items[0].content, "Keep the blue theme");
  }
  const refreshed = await invoke(a, a.runtimeInfo.sessionId);
  assert.deepEqual(refreshed, status);
  assert.deepEqual((await timeline()).entries, before.entries);
  assert.deepEqual((await first.refresh()).agent.activeTurn, a.activeTurn);
  console.log(
    "Paseo 0.17.4: plugin running, client bundle available, selected-session RPC ready, timeline unchanged.",
  );

  if (manual) {
    console.log(
      `\nOpen http://127.0.0.1:${port}/ and select OM sandbox → OM disposable agent.`,
    );
    console.log(
      `Direct agent link: http://127.0.0.1:${port}/h/${dc.getLastServerInfoMessage().serverId}/agent/${a.id}`,
    );
  } else if (process.env.PASEO_OM_PLAYWRIGHT_PATH) {
    const { chromium } = await import(process.env.PASEO_OM_PLAYWRIGHT_PATH);
    const browser = await chromium.launch({
      executablePath: process.env.PASEO_OM_CHROMIUM,
    });
    try {
      for (const viewport of [
        { width: 1400, height: 900 },
        { width: 390, height: 740 },
      ]) {
        const page = await browser.newPage({
          viewport,
          colorScheme: viewport.width < 600 ? "dark" : "light",
        });
        const target = `http://127.0.0.1:${port}/h/${dc.getLastServerInfoMessage().serverId}/agent/${a.id}`;
        try {
          await page.goto(`http://127.0.0.1:${port}/`);
          await page
            .getByText("OM smoke", { exact: true })
            .first()
            .waitFor({ state: "attached", timeout: 8_000 });
          await page.goto(target);
          const contextMeter = page
            .getByTestId("context-window-meter")
            .filter({ visible: true })
            .first();
          if (viewport.width < 600)
            await contextMeter.click({ trial: true, timeout: 10_000 });
          else await contextMeter.hover({ trial: true, timeout: 10_000 });
          await page
            .getByText(
              `OM · ${status.metrics.compaction.percent}% to compaction`,
              { exact: true },
            )
            .click({ timeout: 12_000 });
          await page
            .getByText("Next compaction", { exact: true })
            .waitFor({ timeout: 5_000 });
          await page
            .getByRole("button", {
              name: "Refresh observational memory status",
            })
            .click();
          await page
            .getByText("Reflection pool", { exact: true })
            .waitFor({ timeout: 5_000 });
          const press = (name) =>
            page
              .getByRole("button", { name, exact: true })
              .click({ timeout: 5000 });
          const see = (text) =>
            page
              .getByText(text, { exact: true })
              .filter({ visible: true })
              .waitFor({ timeout: 5000 });
          await press("Browse observations");
          await see("Keep the blue theme");
          assert.equal(
            await page
              .getByText("High · 2026-11-25 13:00 · ~8 tokens", { exact: true })
              .count(),
            3,
          );
          assert.equal(await page.getByText("000000000006").count(), 0);
          if (process.env.PASEO_OM_SCREENSHOTS) {
            // Wait for the compact bottom sheet to finish opening.
            await page.waitForTimeout(500);
            await page.screenshot({
              path: `${process.env.PASEO_OM_SCREENSHOTS}/observations-${viewport.width}.png`,
            });
          }
          await page
            .getByText(/^The user prefers a dark blue/)
            .click({ timeout: 5000 });
          await see("Observation");
          await see("High · 2026-11-25 13:00 · ~38 tokens");
          await page
            .getByText(/when the app reopens\.$/)
            .filter({ visible: true })
            .waitFor({ timeout: 5000 });
          if (process.env.PASEO_OM_SCREENSHOTS) {
            await page.waitForTimeout(500);
            await page.screenshot({
              path: `${process.env.PASEO_OM_SCREENSHOTS}/observation-detail-${viewport.width}.png`,
            });
          }
          await press("Back to observations");
          await page
            .getByText(/^Reading preferences:/)
            .click({ timeout: 5000 });
          await press("Read more");
          await page
            .getByText(/📖.*End of observation\.$/)
            .waitFor({ timeout: 5000 });
          assert.equal(await page.getByText("not part of memory").count(), 0);
          await press("Back to observations");
          await page
            .getByText("Note 1", { exact: true })
            .click({ trial: true, timeout: 5000 });
          await press("Older");
          await see("Note 0");
          await press("Read observation: Note 0");
          await see("Observation");
          await press("Back to observations");
          await see("6–6 of 6");
          await press("Newer");
          await see("Keep the blue theme");
          await press("Recorded");
          await see("Note 5");
          await press("Read observation: Note 5");
          await see("Dropped · High · 2026-11-25 13:00 · ~8 tokens");
          await press("Back to observations");
          await see("Note 5");
          await press("Visible");
          await see("No visible observations.");
          await press("Back to status");
          await press("Browse reflections");
          await see("Color preferences matter");
          await press("Read reflection: Color preferences matter");
          await see("Reflection");
          await see("1 supporting observation · ~6 tokens");
          await press("Back to reflections");
          assert.equal(await page.getByText("aaaaaaaaaaaa").count(), 0);
          await press("Back to status");
          await see("Next compaction");
          assert.deepEqual((await timeline()).entries, before.entries);
          assert.deepEqual(
            (await first.refresh()).agent.activeTurn,
            a.activeTurn,
          );
          console.log(
            `Paseo web ${viewport.width}px: status refreshed and memory browsed; timeline unchanged.`,
          );
        } catch (error) {
          console.error(
            "Browser URL:",
            page.url(),
            "body:",
            (await page.locator("body").innerText()).slice(0, 1600),
          );
          throw error;
        } finally {
          await page.close();
        }
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  await dc.close();
}
