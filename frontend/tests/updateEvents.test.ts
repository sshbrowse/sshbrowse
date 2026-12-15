import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import * as events from "../src/lib/menuEvents.ts";
import { preferenceKeys } from "../src/lib/storage.ts";
import { canCheckForUpdates, githubReleaseURL } from "../src/lib/updates.ts";
import { appActions, updateListeners } from "./appScript.ts";
import { storage } from "./storage.ts";

const actions = appActions("emitCheckForUpdates", "emitDownloadUpdate", "emitRestartUpdate", "setCheckUpdatesOnStartup");
const listeners = updateListeners();
const release = {
  automatic: true, checked: true, version: "2.0.0", error: "",
  releaseURL: "https://github.com/sshbrowse/sshbrowse/releases/tag/v2.0.0",
};

function app(localStorage = storage()) {
  const emitted: string[] = [];
  type Handler = (event: { data: unknown }) => void;
  const handlers = new Map<string, Handler>();
  const state = vm.createContext({
    ...events, preferenceKeys, canCheckForUpdates, githubReleaseURL,
    Date, setTimeout, clearTimeout, localStorage, persistPreference: localStorage.setItem,
    updateInfo: null, startupCheckScheduled: false, checkUpdatesOnStartup: true, backupBusy: false,
    startupPromptWanted: true, updatePrompt: null, updateStatus: "", updateError: false,
    updateBusy: false, updateAvailable: false, updateReady: false, updateReleaseURL: "",
    updateCheckStartedAt: 0, updateCheckResultTimer: null, manualUpdateCheckMinimumDurationMs: 1000,
    Events: {
      On: (name: string, handler: Handler) => handlers.set(name, handler),
      Emit: async (name: string) => { emitted.push(name); },
    },
  });
  actions.runInContext(state);
  listeners.runInContext(state);
  function send(name: string, data?: unknown) {
    const handler = handlers.get(name);
    assert.ok(handler, `missing listener for ${name}`);
    handler({ data });
  }
  return { state, emitted, send };
}

test("backup operations block update actions and preference writes until they finish", () => {
  const preferences = storage({ [preferenceKeys.checkUpdatesOnStartup]: "true" });
  const { state, emitted } = app(preferences);
  function requestUpdates() {
    state.emitCheckForUpdates();
    state.emitDownloadUpdate();
    state.emitRestartUpdate();
    state.setCheckUpdatesOnStartup(false);
  }
  state.backupBusy = true;
  requestUpdates();
  assert.deepEqual(emitted, []);
  assert.equal(state.checkUpdatesOnStartup, true);
  assert.equal(preferences.getItem(preferenceKeys.checkUpdatesOnStartup), "true");

  state.backupBusy = false;
  requestUpdates();
  assert.deepEqual(emitted, ["menu:checkForUpdates", "update:download-request", "wails:updater:user:restart"]);
  assert.equal(state.checkUpdatesOnStartup, false);
  assert.equal(preferences.getItem(preferenceKeys.checkUpdatesOnStartup), "false");
});

test("startup info schedules one check per launch and honors opt-out", () => {
  const preferences = storage({ "sshbrowse.updates.lastStartupCheck": String(Date.now()) });
  for (const { send, emitted } of [app(preferences), app(preferences)]) {
    send("update:info", { availability: "package-manager" });
    send("update:info", { availability: "package-manager" });
    assert.deepEqual(emitted, ["update:startup-check"]);
  }
  const disabled = app();
  disabled.state.checkUpdatesOnStartup = false;
  disabled.send("update:info", { availability: "supported" });
  assert.deepEqual(disabled.emitted, []);
  const development = app();
  development.send("update:info", { availability: "development" });
  assert.deepEqual(development.emitted, []);
});

for (const [scenario, result, enabled, expectedURL] of [
  ["valid release", release, true, release.releaseURL],
  ["invalid link", { ...release, releaseURL: "https://example.invalid/" }, true, ""],
  ["opt-out", release, false, release.releaseURL],
  ["offline", { ...release, version: "", error: "offline" }, true, ""],
] as const) {
  test(`automatic update notice and no unsolicited download: ${scenario}`, () => {
    const { state, send, emitted } = app();
    state.checkUpdatesOnStartup = enabled;
    send("update:check-result", result);
    assert.deepEqual(emitted, []);
    assert.equal(state.updateError, false);
    assert.equal(state.updateBusy, false);
    assert.equal(state.updateReleaseURL, expectedURL);
    if (result.error) assert.equal(state.updateStatus, "");
    if (enabled && expectedURL) {
      assert.equal(state.updateAvailable, true);
      assert.equal(state.updatePrompt?.version, release.version);
    } else {
      assert.equal(state.updatePrompt, null);
    }
  });
}

test("manual results report failures and success even with startup checks disabled", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1 });
  const { state, send } = app();
  state.checkUpdatesOnStartup = false;
  send("update:check-started");
  assert.equal(state.updateBusy, true);
  send("update:check-result", { ...release, automatic: false, version: "", error: "offline" });
  t.mock.timers.tick(1000);
  assert.equal(state.updateBusy, false);
  assert.equal(state.updateError, true);
  assert.match(state.updateStatus, /offline/);
  send("update:check-started");
  send("update:check-result", { ...release, automatic: false });
  t.mock.timers.tick(1000);
  assert.equal(state.updateAvailable, true);
  assert.equal(state.updateBusy, false);
  assert.equal(state.updateError, false);
  assert.equal(state.updatePrompt, null);
});

test("late automatic results cannot replace a manual check or its delayed result", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1 });
  const { state, send } = app();
  send("update:check-started");
  send("update:check-result", release);
  assert.equal(state.updateStatus, "Checking for updates…");
  assert.equal(state.updateBusy, true);
  t.mock.timers.tick(300);
  send("update:check-result", { ...release, automatic: false, version: "" });
  send("update:check-result", release);
  t.mock.timers.tick(699);
  assert.equal(state.updateStatus, "Checking for updates…");
  t.mock.timers.tick(1);
  send("update:check-result", release);
  assert.equal(state.updateStatus, "SSHBrowse is up to date.");
  assert.equal(state.updatePrompt, null);
});

test("late automatic results cannot replace a staged update", () => {
  const { state, send } = app();
  send("wails:updater:update-ready");
  send("update:check-result", release);
  assert.equal(state.updateReady, true);
  assert.equal(state.updateAvailable, false);
  assert.equal(state.updateStatus, "Update ready. Restart to use the new version.");
});
