import assert from "node:assert/strict";
import test from "node:test";
import { defaultCustomPalette } from "../src/lib/customPalette.ts";
import { storage } from "./storage.ts";
import {
  loadBroadcastMode,
  loadPreferences,
  normalizeTerminalScrollback,
  preferenceKeys,
  savePreference,
  terminalScrollbackDefault,
  terminalScrollbackMaximum,
  terminalScrollbackMinimum,
} from "../src/lib/storage.ts";

test("missing or invalid settings keep right-click paste and Send Lines off and paste warnings on", () => {
  const invalid = storage({
    [preferenceKeys.rightClickToPaste]: "1",
    [preferenceKeys.terminalPasteWarningsDisabled]: "maybe",
    [preferenceKeys.terminalSendLinesEnabled]: "yes",
    [preferenceKeys.terminalPasteDelayMs]: "10001",
  });
  for (const source of [storage(), invalid]) {
    const prefs = loadPreferences(source);
    assert.equal(prefs.rightClickToPaste, false);
    assert.equal(prefs.terminalPasteWarningsDisabled, false);
    assert.equal(prefs.terminalSendLinesEnabled, false);
    assert.equal(prefs.terminalPasteDelayMs, 0);
  }
});

test("explicit clipboard preferences survive a reload", () => {
  const prefs = loadPreferences(storage({
    [preferenceKeys.rightClickToPaste]: "true",
    [preferenceKeys.copyOnSelection]: "false",
    [preferenceKeys.terminalPasteWarningsDisabled]: "true",
  }));
  assert.equal(prefs.rightClickToPaste, true);
  assert.equal(prefs.copyOnSelection, false);
  assert.equal(prefs.terminalPasteWarningsDisabled, true);
});

test("startup update checks honor a saved opt-out", () => {
  assert.equal(loadPreferences(storage()).checkUpdatesOnStartup, true);
  assert.equal(loadPreferences(storage({ [preferenceKeys.checkUpdatesOnStartup]: "false" })).checkUpdatesOnStartup, false);
});

test("broadcast remembers the last mode and defaults to Command for unknown values", () => {
  const preferences = storage();
  assert.equal(loadBroadcastMode(preferences), "command");
  savePreference(preferences, preferenceKeys.broadcastMode, "live");
  assert.equal(loadBroadcastMode(preferences), "live");
  savePreference(preferences, preferenceKeys.broadcastMode, "command");
  assert.equal(loadBroadcastMode(preferences), "command");
  savePreference(preferences, preferenceKeys.broadcastMode, "unknown");
  assert.equal(loadBroadcastMode(preferences), "command");
});

test("interface scale stays within supported bounds", () => {
  assert.equal(
    loadPreferences(storage({ [preferenceKeys.interfaceScale]: "2" })).interfaceScale,
    1.6,
  );
  assert.equal(
    loadPreferences(storage({ [preferenceKeys.interfaceScale]: "0.5" })).interfaceScale,
    0.8,
  );
});

test("terminal scrollback normalizes finite values within supported bounds", () => {
  assert.equal(terminalScrollbackDefault, 1000);
  assert.equal(terminalScrollbackMinimum, 0);
  assert.equal(terminalScrollbackMaximum, 50000);
  for (const [value, expected] of [[0, 0], [12.4, 12], [12.5, 13], [-1, 0], [50001, 50000], [Number.MAX_VALUE, 50000]]) {
    assert.equal(normalizeTerminalScrollback(value), expected);
  }
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(normalizeTerminalScrollback(value), terminalScrollbackDefault);
  }
});

test("terminal scrollback loads integer values and clamps their bounds", () => {
  const preferences = storage();
  for (const [value, expected] of [["0", 0], ["50000", 50000], ["-10", 0], ["50001", 50000], [" 2000 ", 2000]] as const) {
    savePreference(preferences, preferenceKeys.terminalScrollbackLines, value);
    assert.equal(preferences.getItem(preferenceKeys.terminalScrollbackLines), value);
    assert.equal(loadPreferences(preferences).terminalScrollbackLines, expected, JSON.stringify(value));
  }
  for (const value of ["", " ", "broken", "NaN", "Infinity", "1.5", "0x100", "1e3", "null", "[]", "9".repeat(400)]) {
    const invalid = storage({ [preferenceKeys.terminalScrollbackLines]: value });
    assert.equal(loadPreferences(invalid).terminalScrollbackLines, terminalScrollbackDefault, JSON.stringify(value));
  }
});

test("unavailable storage leaves paste warnings enabled and tolerates writes", () => {
  const unavailable = {
    getItem() { throw new Error("storage unavailable"); },
    setItem() { throw new Error("storage unavailable"); },
  };
  assert.equal(loadPreferences(unavailable).terminalPasteWarningsDisabled, false);
  savePreference(unavailable, preferenceKeys.sidebarVisible, "false");
});

test("corrupt local preferences do not prevent startup", () => {
  const prefs = loadPreferences(storage({
    [preferenceKeys.collapsedFolders]: "{broken",
    [preferenceKeys.customPalette]: "broken",
    [preferenceKeys.interfaceScale]: "not-a-scale",
  }));
  assert.deepEqual(prefs.collapsedFolders, {});
  assert.deepEqual(prefs.customPalette, defaultCustomPalette);
  assert.equal(prefs.interfaceScale, 1);
});
