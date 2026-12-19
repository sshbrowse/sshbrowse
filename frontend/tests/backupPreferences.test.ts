import assert from "node:assert/strict";
import test from "node:test";
import {
  applyBackupPreferences,
  captureBackupPreferences,
  validateBackupPreferences,
} from "../src/lib/backupPreferences.ts";
import { preferenceKeys } from "../src/lib/storage.ts";
import { storage } from "./storage.ts";

test("capture exports effective preferences and excludes unknown keys", () => {
  const source = storage({
    [preferenceKeys.sidebarWidth]: "999",
    [preferenceKeys.sidebarVisible]: "false",
    [preferenceKeys.sidebarCompact]: "true",
    [preferenceKeys.terminalPasteDelayMs]: "100",
    [preferenceKeys.terminalSendLinesEnabled]: "true",
    [preferenceKeys.collapsedFolders]: JSON.stringify(["prod", "dev"]),
    [preferenceKeys.interfaceScale]: "1.26",
    [preferenceKeys.sftpOverrideEnabled]: "true",
    [preferenceKeys.sftpExecutable]: "/opt/homebrew/opt/openssh/bin/sftp",
    "sshbrowse.future.setting": "future",
  });

  const result = captureBackupPreferences(source);
  assert.equal(result[preferenceKeys.sidebarCompact], "true");
  assert.equal(result[preferenceKeys.terminalPasteDelayMs], "100");
  assert.equal(result[preferenceKeys.terminalSendLinesEnabled], "true");
  assert.equal(result[preferenceKeys.sidebarWidth], "360");
  assert.equal(result[preferenceKeys.sidebarVisible], "false");
  assert.equal(result[preferenceKeys.collapsedFolders], '["dev","prod"]');
  assert.equal(result[preferenceKeys.interfaceScale], "1.3");
  assert.equal(result[preferenceKeys.sftpOverrideEnabled], undefined);
  assert.equal(result[preferenceKeys.sftpExecutable], undefined);
  assert.equal(result["sshbrowse.future.setting"], undefined);
  assert.equal(result[preferenceKeys.themeName], "classic");
});

test("capture surfaces storage read failures instead of exporting defaults", () => {
  assert.throws(() => captureBackupPreferences({
    getItem() {
      throw new Error("storage unavailable");
    },
    setItem() {},
  }), /storage unavailable/);
});

test("validation requires the exact known settings and rejects unsafe values", () => {
  const valid = captureBackupPreferences(storage());
  assert.deepEqual(validateBackupPreferences(valid), valid);
  assert.doesNotThrow(() => validateBackupPreferences({ ...valid, [preferenceKeys.interfaceScale]: "1" }));

  const { [preferenceKeys.themeName]: _theme, ...missing } = valid;
  assert.throws(() => validateBackupPreferences(missing), /missing/);
  assert.throws(
    () => validateBackupPreferences({ ...valid, "sshbrowse.unknown": "true" }),
    /incomplete|unsupported/,
  );
  for (const [key, value] of [
    [preferenceKeys.sidebarVisible, "yes"],
    [preferenceKeys.terminalScrollbackLines, "50001"],
    [preferenceKeys.collapsedFolders, '["ok",""]'],
    [preferenceKeys.collapsedFolders, '["Team","Team"]'],
  ]) {
    assert.throws(() => validateBackupPreferences({ ...valid, [key]: value }), /invalid/, `${key} = ${value}`);
  }
  for (const path of [".", "Team/../Prod", "Team//Prod", " Team", "Team\tProd", "x".repeat(256)]) {
    assert.throws(
      () => validateBackupPreferences({ ...valid, [preferenceKeys.collapsedFolders]: JSON.stringify([path]) }),
      /invalid/,
      `rejected folder path ${JSON.stringify(path)}`,
    );
  }
});

const initial = {
  [preferenceKeys.sidebarVisible]: "false",
  "sshbrowse.future.setting": "preserve",
};

test("a local storage write failure rolls back all preferences and skips the backend operation", async (t) => {
  const target = storage(initial);
  const imported = captureBackupPreferences(storage({ [preferenceKeys.sidebarVisible]: "true" }));
  const originalSetItem = target.setItem;
  let failedOnce = false;
  target.setItem = (key, value) => {
    if (key === preferenceKeys.terminalScrollbackLines && !failedOnce) {
      failedOnce = true;
      throw new Error("quota exceeded");
    }
    originalSetItem(key, value);
  };
  const commit = t.mock.fn(async () => {});
  await assert.rejects(applyBackupPreferences(target, imported, commit), /quota exceeded/);
  assert.equal(commit.mock.callCount(), 0);
  assert.deepEqual(target.snapshot(), initial);
});

test("backend failure restores exact prior settings and preserves transient keys", async () => {
  const target = storage(initial);
  const imported = captureBackupPreferences(storage({ [preferenceKeys.sidebarVisible]: "true" }));

  await assert.rejects(
    applyBackupPreferences(target, imported, async () => {
      assert.equal(target.getItem(preferenceKeys.sidebarVisible), "true");
      throw new Error("backend commit failed");
    }),
    /backend commit failed/,
  );
  assert.deepEqual(target.snapshot(), initial);
});

test("successful apply returns the backend result and writes imported settings", async () => {
  const target = storage(initial);
  const imported = captureBackupPreferences(storage({
    [preferenceKeys.sidebarVisible]: "true",
    [preferenceKeys.themeName]: "fjord",
  }));

  const result = await applyBackupPreferences(target, imported, async () => ({ added: 3, skipped: 1 }));
  assert.deepEqual(result, { added: 3, skipped: 1 });
  assert.equal(target.getItem(preferenceKeys.sidebarVisible), "true");
  assert.equal(target.getItem(preferenceKeys.themeName), "fjord");
  assert.equal(target.getItem("sshbrowse.future.setting"), "preserve");
});

test("null preferences leave storage untouched while still committing the import", async () => {
  const target = storage(initial);
  const result = await applyBackupPreferences(target, null, async () => "committed");
  assert.equal(result, "committed");
  assert.deepEqual(target.snapshot(), initial);
});

test("custom colors round-trip and old complete backups receive a default palette", async () => {
  const palette = { surface: "#112233", accent: "#abcdee", terminal: "#000000" };
  const captured = captureBackupPreferences(storage({
    [preferenceKeys.themeName]: "custom",
    [preferenceKeys.customPalette]: JSON.stringify(palette),
  }));
  const target = storage();
  await applyBackupPreferences(target, captured, async () => undefined);
  assert.equal(target.getItem(preferenceKeys.customPalette), JSON.stringify(palette));
  assert.equal(target.getItem(preferenceKeys.themeName), "custom");

  const current = captureBackupPreferences(storage());
  const {
    [preferenceKeys.customPalette]: _palette,
    [preferenceKeys.sidebarCompact]: _compact,
    [preferenceKeys.terminalPasteDelayMs]: _delay,
    [preferenceKeys.terminalSendLinesEnabled]: _sendLines,
    ...legacy
  } = current;
  assert.deepEqual(validateBackupPreferences(legacy), { ...current, [preferenceKeys.sidebarCompact]: "false" });
  assert.throws(() => validateBackupPreferences({ ...legacy, [preferenceKeys.themeName]: "custom" }), /missing/);
  for (const bad of ["null", "[]", '{"surface":"red","accent":"#123456","terminal":"#000000"}', JSON.stringify({ ...palette, extra: "#000000" })]) {
    assert.throws(() => validateBackupPreferences({ ...current, [preferenceKeys.customPalette]: bad }), /invalid/);
  }
});
