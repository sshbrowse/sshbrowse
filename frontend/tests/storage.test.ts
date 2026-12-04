import { defaultCustomPalette } from "../src/lib/customPalette.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {
  loadBroadcastMode,
  loadPreferences,
  normalizeTerminalScrollback,
  preferenceKeys,
  saveCollapsedFolders,
  savePreference,
  terminalScrollbackDefault,
  terminalScrollbackMaximum,
  terminalScrollbackMinimum,
} from "../src/lib/storage.ts";

function storage(values: Record<string, string> = {}) {
  const entries = new Map(Object.entries(values));
  return {
    getItem(key: string) {
      return entries.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      entries.set(key, value);
    },
    value(key: string) {
      return entries.get(key) ?? null;
    },
  };
}

const expectedDefaults = {
  sidebarWidth: 248,
  sidebarVisible: true,
  sidebarCompact: true,
  tilingMode: false,
  rightClickToPaste: false,
  copyOnSelection: true,
  checkUpdatesOnStartup: true,
  terminalScrollbackLines: 1000,
  collapsedFolders: {},
  terminalPasteWarningsDisabled: false,
  terminalPasteDelayMs: 0,
  terminalSendLinesEnabled: false,
  themeName: "classic",
  customPalette: defaultCustomPalette,
  terminalColors: "follow",
  uiSize: "standard",
  terminalFontSize: 14,
  interfaceScale: 1,
  terminalFontName: "system",
};

test("current preferences load correctly", () => {
  const preferences = storage({
    [preferenceKeys.sidebarWidth]: "280",
    [preferenceKeys.sidebarVisible]: "false",
    [preferenceKeys.sidebarCompact]: "false",
    [preferenceKeys.tilingMode]: "true",
    [preferenceKeys.rightClickToPaste]: "true",
    [preferenceKeys.copyOnSelection]: "false",
    [preferenceKeys.terminalScrollbackLines]: "5000",
    [preferenceKeys.collapsedFolders]: JSON.stringify(["prod", 42]),
    [preferenceKeys.terminalPasteWarningsDisabled]: "true",
    [preferenceKeys.terminalPasteDelayMs]: "100",
    [preferenceKeys.terminalSendLinesEnabled]: "true",
    [preferenceKeys.themeName]: "oled",
    [preferenceKeys.terminalColors]: "neutral",
    [preferenceKeys.uiSize]: "large",
    [preferenceKeys.terminalFontSize]: "18",
    [preferenceKeys.interfaceScale]: "1.3",
    [preferenceKeys.terminalFontName]: "jetbrains",
  });

  assert.deepEqual(loadPreferences(preferences), {
    sidebarWidth: 280,
    sidebarVisible: false,
    sidebarCompact: false,
    tilingMode: true,
    rightClickToPaste: true,
    copyOnSelection: false,
    checkUpdatesOnStartup: true,
    terminalScrollbackLines: 5000,
    collapsedFolders: { prod: true },
    terminalPasteWarningsDisabled: true,
    terminalPasteDelayMs: 100,
    terminalSendLinesEnabled: true,
    themeName: "oled",
    customPalette: defaultCustomPalette,
    terminalColors: "neutral",
    uiSize: "large",
    terminalFontSize: 18,
    interfaceScale: 1.3,
    terminalFontName: "jetbrains",
  });
});

test("missing preferences use defaults", () => {
  assert.deepEqual(loadPreferences(storage()), expectedDefaults);
});

test("invalid preference values fall back to safe defaults", () => {
  const preferences = storage({
    [preferenceKeys.sidebarWidth]: "not-a-width",
    [preferenceKeys.sidebarVisible]: "maybe",
    [preferenceKeys.sidebarCompact]: "maybe",
    [preferenceKeys.tilingMode]: "1",
    [preferenceKeys.rightClickToPaste]: "1",
    [preferenceKeys.copyOnSelection]: "1",
    [preferenceKeys.terminalScrollbackLines]: "broken",
    [preferenceKeys.collapsedFolders]: "{broken",
    [preferenceKeys.terminalPasteWarningsDisabled]: "maybe",
    [preferenceKeys.terminalPasteDelayMs]: "10001",
    [preferenceKeys.themeName]: "unknown",
    [preferenceKeys.terminalColors]: "custom",
    [preferenceKeys.uiSize]: "huge",
    [preferenceKeys.terminalFontSize]: "500",
    [preferenceKeys.interfaceScale]: "not-a-scale",
    [preferenceKeys.terminalFontName]: "comic",
  });

  assert.deepEqual(loadPreferences(preferences), expectedDefaults);
});

test("older theme preferences keep following the interface", () => {
  const preferences = storage({ [preferenceKeys.themeName]: "oled" });
  assert.equal(loadPreferences(preferences).terminalColors, "follow");
  assert.equal(preferences.value(preferenceKeys.terminalColors), null);

  savePreference(preferences, preferenceKeys.terminalColors, "neutral");
  assert.equal(loadPreferences(preferences).terminalColors, "neutral");
  savePreference(preferences, preferenceKeys.terminalColors, "follow");
  assert.equal(loadPreferences(preferences).terminalColors, "follow");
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

test("explicit Warm and Moss preferences survive the new default", () => {
  assert.equal(loadPreferences(storage({ [preferenceKeys.themeName]: "warm" })).themeName, "warm");
  assert.equal(loadPreferences(storage({ [preferenceKeys.themeName]: "moss" })).themeName, "moss");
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
  for (const [value, expected] of [["0", 0], ["50000", 50000], ["-10", 0], ["50001", 50000], [" 2000 ", 2000]] as const) {
    assert.equal(loadPreferences(storage({ [preferenceKeys.terminalScrollbackLines]: value })).terminalScrollbackLines, expected);
  }
  for (const value of ["", " ", "broken", "NaN", "Infinity", "1.5", "0x100", "1e3", "null", "[]", "9".repeat(400)]) {
    assert.equal(loadPreferences(storage({ [preferenceKeys.terminalScrollbackLines]: value })).terminalScrollbackLines, terminalScrollbackDefault);
  }
});

test("terminal scrollback persists zero and the maximum", () => {
  const preferences = storage();
  for (const value of [terminalScrollbackMinimum, terminalScrollbackMaximum]) {
    savePreference(preferences, preferenceKeys.terminalScrollbackLines, String(value));
    assert.equal(loadPreferences(preferences).terminalScrollbackLines, value);
  }
});

test("preference writes use the current namespace", () => {
  const preferences = storage();

  savePreference(preferences, preferenceKeys.sidebarVisible, "false");
  saveCollapsedFolders(preferences, { prod: true, stale: true }, ["prod"]);

  assert.equal(preferences.value(preferenceKeys.sidebarVisible), "false");
  assert.equal(preferences.value(preferenceKeys.collapsedFolders), JSON.stringify(["prod"]));
});

test("preference reads fall back safely when storage is unavailable", () => {
  const preferences = {
    getItem() {
      throw new Error("storage unavailable");
    },
    setItem() {
      throw new Error("storage unavailable");
    },
  };

  assert.deepEqual(loadPreferences(preferences), expectedDefaults);
  savePreference(preferences, preferenceKeys.sidebarVisible, "false");
});

test("custom palettes survive storage and malformed values fall back safely", () => {
  const palette = { surface: "#112233", accent: "#AABBCC", terminal: "#010203" };
  const loaded = loadPreferences(storage({
    [preferenceKeys.themeName]: "custom",
    [preferenceKeys.customPalette]: JSON.stringify(palette),
  }));
  assert.equal(loaded.themeName, "custom");
  assert.deepEqual(loaded.customPalette, { ...palette, accent: "#aabbcc" });
  for (const value of ["broken", "null", "[]", '{}', '{"surface":"red","accent":"#123456","terminal":"#000000"}']) {
    assert.deepEqual(loadPreferences(storage({ [preferenceKeys.customPalette]: value })).customPalette, defaultCustomPalette);
  }
});
