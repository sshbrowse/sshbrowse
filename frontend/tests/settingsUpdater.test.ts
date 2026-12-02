import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { compile } from "svelte/compiler";
import { render } from "svelte/server";

test("Settings shows check, download, retry, and restart controls for each update state", async () => {
  const source = readFileSync(new URL("../src/lib/SettingsPage.svelte", import.meta.url), "utf8");
  const compiled = compile(source, { filename: "SettingsPage.svelte", generate: "server" }).js.code;
  // Icons do not affect the update controls; replace them so Node can render
  // this component without a loader for Lucide's .svelte files.
  const code = compiled
    .replace(/^import BackupPanel from .*;$/gm, "const BackupPanel = () => {};")
    .replace(/^import (\w+) from ["']@lucide\/svelte\/icons\/[^"']+["'];$/gm, "const $1 = () => {};")
    .replace('from "./customPalette"', `from ${JSON.stringify(new URL("../src/lib/customPalette.ts", import.meta.url).href)}`)
    .replace('from "./errors"', `from ${JSON.stringify(new URL("../src/lib/errors.ts", import.meta.url).href)}`)
    .replace('from "./updates"', `from ${JSON.stringify(new URL("../src/lib/updates.ts", import.meta.url).href)}`)
    .replace('from "./storage"', `from ${JSON.stringify(new URL("../src/lib/storage.ts", import.meta.url).href)}`);
  const directory = mkdtempSync(join(process.cwd(), "node_modules/.settings-updater-test-"));
  try {
    const path = join(directory, "SettingsPage.mjs");
    writeFileSync(path, code);
    const { default: SettingsPage } = await import(pathToFileURL(path).href);
    const props = {
      sessionsOpen: false,
      backupBusy: false,
      themeName: "classic",
      customPalette: { surface: "#15191e", accent: "#c9ae79", terminal: "#101418" },
      terminalColors: "neutral",
      uiSize: "normal",
      interfaceScale: 1,
      terminalFontSize: 14,
      terminalFontName: "default",
      rightClickToPaste: false,
      copyOnSelection: false,
      terminalPasteWarningsDisabled: false,
      terminalScrollbackLines: 1000,
      sidebarWidth: 240,
      sftpExecutable: null,
      updateInfo: { version: "1.0.0", availability: "supported", message: "" },
      updateStatus: "",
      updateError: false,
      updateBusy: false,
      updateAvailable: false,
      updateReady: false,
      checkUpdatesOnStartup: true,
      updateReleaseURL: "",
    };

    const initial = render(SettingsPage, { props }).body;
    assert.match(initial, /Check for updates/);
    assert.match(initial, /role="switch"[^>]*aria-label="Check for updates on startup"[^>]*aria-checked="true"/);
    const disabledStartup = render(SettingsPage, { props: { ...props, checkUpdatesOnStartup: false } }).body;
    assert.match(disabledStartup, /aria-label="Check for updates on startup"[^>]*aria-checked="false"/);
    assert.doesNotMatch(initial, /Download update|Restart to update/);

    const current = render(SettingsPage, { props: { ...props, updateStatus: "SSHBrowse is up to date." } }).body;
    assert.match(current, /SSHBrowse is up to date\./);
    assert.match(current, /Check for updates/);

    const available = render(SettingsPage, { props: { ...props, updateAvailable: true, updateStatus: "Version 0.5.1 is available." } }).body;
    assert.match(available, /Version 0\.5\.1 is available\./);
    assert.match(available, /Download update/);
    assert.doesNotMatch(available, /Restart to update/);

    const linuxAvailable = render(SettingsPage, { props: { ...props, updateAvailable: true, updateInfo: { ...props.updateInfo, availability: "package-manager" } } }).body;
    assert.match(linuxAvailable, /View release/);
    assert.doesNotMatch(linuxAvailable, /Download update|Restart to update/);

    const ready = render(SettingsPage, { props: { ...props, updateReady: true, updateStatus: "Update ready. Restart to use the new version." } }).body;
    assert.match(ready, /Restart to update/);
    assert.match(ready, /Update ready\. Restart to use the new version\./);
    assert.doesNotMatch(ready, /Download update/);

    for (const [label, overrides] of [
      ["Check for updates", {}],
      ["Download update", { updateAvailable: true }],
      ["Restart to update", { updateReady: true }],
      ["View release", { updateAvailable: true, updateInfo: { ...props.updateInfo, availability: "package-manager" } }],
    ] as const) {
      const busy = render(SettingsPage, { props: { ...props, ...overrides, backupBusy: true, updateReleaseURL: "https://github.com/sshbrowse/sshbrowse/releases/tag/v2.0.0" } }).body;
      const action = busy.match(new RegExp(`<button[^>]*>${label}</button>`));
      assert.ok(action, `missing ${label} button`);
      assert.match(action[0], /\sdisabled(?:\s|=|>)/, `${label} must be disabled during a backup`);
      assert.match(busy, /<button[^>]*disabled[^>]*aria-label="Check for updates on startup"/);
      assert.match(busy, /<button[^>]*disabled[^>]*>Release notes ↗<\/button>/);
    }

    const failed = render(SettingsPage, { props: { ...props, updateError: true, updateStatus: "Update failed: network unavailable" } }).body;
    assert.match(failed, /role="alert"[^>]*>Update failed: network unavailable/);
    assert.match(failed, /Check for updates/);

    for (const availability of ["development", "package-manager"] as const) {
      const message = availability === "development"
        ? "In-app updates are unavailable for development builds."
        : "Updates for DEB and RPM installations are handled by your package manager.";
      const unsupported = render(SettingsPage, { props: { ...props, updateInfo: { version: "1.0.0", availability, message } } }).body;
      assert.ok(unsupported.includes(message));
      assert.doesNotMatch(unsupported, /Download update|Restart to update/);
      if (availability === "package-manager") assert.match(unsupported, /Check for updates/);
      else assert.doesNotMatch(unsupported, /Check for updates/);
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("Update notice links to the exact release and offers downloads only for supported installations", async () => {
  const source = readFileSync(new URL("../src/lib/UpdateNotice.svelte", import.meta.url), "utf8");
  const compiled = compile(source, { filename: "UpdateNotice.svelte", generate: "server" }).js.code;
  const directory = mkdtempSync(join(process.cwd(), "node_modules/.update-notice-test-"));
  try {
    const path = join(directory, "UpdateNotice.mjs");
    writeFileSync(path, compiled);
    const { default: UpdateNotice } = await import(pathToFileURL(path).href);
    const release = { version: "0.2.0", releaseURL: "https://github.com/sshbrowse/sshbrowse/releases/tag/v0.2.0" };
    const supported = render(UpdateNotice, { props: { release, canDownload: true } }).body;
    assert.match(supported, /SSHBrowse 0\.2\.0 is available/);
    assert.match(supported, /href="https:\/\/github.com\/sshbrowse\/sshbrowse\/releases\/tag\/v0.2.0"/);
    assert.match(supported, /Download update/);
    assert.match(supported, /Later/);
    assert.doesNotMatch(supported, /Restart to update/);
    const linux = render(UpdateNotice, { props: { release, canDownload: false } }).body;
    assert.match(linux, /View release/);
    assert.doesNotMatch(linux, /Download update|Restart to update/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
