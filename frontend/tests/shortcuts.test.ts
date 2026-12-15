import assert from "node:assert/strict";
import test from "node:test";
import { keyboardEvent } from "./keyboard.ts";

import {
  linuxShortcutFor,
  pageApplicationShortcutFor,
  tabCommandFor,
  terminalFontCommandFor,
  terminalSearchShortcutFor,
  windowsShortcutFor,
} from "../src/lib/shortcuts.ts";
import { macTerminalEditingInputFor } from "../src/lib/terminalInput.ts";

test("platform-specific shortcuts ignore other desktops", () => {
  const local = keyboardEvent({ key: "t", ctrlKey: true, shiftKey: true });
  assert.equal(linuxShortcutFor(local, "mac"), null);
  assert.equal(linuxShortcutFor(local, "windows"), null);
  assert.equal(windowsShortcutFor(local, "linux"), null);
  assert.equal(windowsShortcutFor(local, "mac"), null);
});

test("terminal search uses Command+F on macOS and Ctrl+Shift+F elsewhere", () => {
  assert.equal(terminalSearchShortcutFor(keyboardEvent({ key: "f", metaKey: true }), "mac"), true);
  assert.equal(terminalSearchShortcutFor(keyboardEvent({ key: "f", metaKey: true, shiftKey: true }), "mac"), false);
  for (const platform of ["linux", "windows"] as const) {
    assert.equal(terminalSearchShortcutFor(keyboardEvent({ key: "F", ctrlKey: true, shiftKey: true }), platform), true);
    assert.equal(terminalSearchShortcutFor(keyboardEvent({ key: "f", ctrlKey: true }), platform), false);
    assert.equal(terminalSearchShortcutFor(keyboardEvent({ key: "f", ctrlKey: true, shiftKey: true, altKey: true }), platform), false);
    assert.equal(terminalSearchShortcutFor(keyboardEvent({ key: "f", metaKey: true }), platform), false);
  }
  assert.equal(terminalSearchShortcutFor(keyboardEvent({ key: "f", ctrlKey: true }), "mac"), false);
});

test("macOS keeps Command tab shortcuts and does not claim Ctrl input", () => {
  assert.deepEqual(tabCommandFor(keyboardEvent({ key: "9", metaKey: true }), "mac"), { kind: "last" });
  assert.equal(tabCommandFor(keyboardEvent({ key: "9", ctrlKey: true }), "mac"), null);
});

for (const [platform, shortcutFor] of [["windows", windowsShortcutFor], ["linux", linuxShortcutFor]] as const) {
  test(`${platform} uses Ctrl for tab and font shortcuts`, () => {
    assert.deepEqual(tabCommandFor(keyboardEvent({ key: "1", ctrlKey: true }), platform), { kind: "select", index: 0 });
    const next = keyboardEvent({ code: "BracketRight", key: "]", ctrlKey: true, shiftKey: true });
    assert.deepEqual(tabCommandFor(next, platform), { kind: "next" });
    assert.equal(tabCommandFor(keyboardEvent({ key: "1", metaKey: true }), platform), null);
    assert.equal(tabCommandFor(keyboardEvent({ key: "1", ctrlKey: true, metaKey: true }), platform), null);
    assert.equal(terminalFontCommandFor(keyboardEvent({ key: "=", ctrlKey: true }), platform), "increase");
    assert.equal(terminalFontCommandFor(keyboardEvent({ key: "-", ctrlKey: true }), platform), "decrease");
    assert.equal(terminalFontCommandFor(keyboardEvent({ key: "0", metaKey: true }), platform), null);
  });

  test(`${platform} terminal and page agree on application shortcuts`, () => {
    function check(keys: Partial<KeyboardEvent>, expected: string | null) {
      const event = keyboardEvent({ ctrlKey: true, ...keys });
      assert.equal(shortcutFor(event, platform), expected, `terminal ${JSON.stringify(keys)}`);
      assert.equal(pageApplicationShortcutFor(event, platform), expected, `page ${JSON.stringify(keys)}`);
    }
    const shifted = {
      n: "newTab", t: "newLocalTerminal", p: "newSFTP", w: "closeTab", b: "toggleSidebar", B: "toggleSidebar",
      c: "editCopy", v: "editPaste", x: "editCut", a: "editSelectAll",
    };
    for (const [key, shortcut] of Object.entries(shifted)) check({ key, shiftKey: true }, shortcut);
    const alternate = { n: "newConnection", m: "minimise", q: "quit", z: "editUndo" };
    for (const [key, shortcut] of Object.entries(alternate)) check({ key, altKey: true }, shortcut);
    check({ key: "z", altKey: true, shiftKey: true }, "editRedo");
    check({ key: "," }, "settings");
    check({ key: ",", shiftKey: true }, null);
    check({ key: ",", altKey: true }, null);
    check({ key: "+", code: "Equal", shiftKey: true }, "increaseFont");
    check({ key: "=", code: "Equal" }, "increaseFont");
    check({ key: "-" }, "decreaseFont");
    check({ key: "0" }, "resetFont");
    for (const key of ["t", "c", "d"]) check({ key }, null);
  });
}

test("macOS application shortcuts take precedence over terminal editing mappings", () => {
  const tabShortcut = keyboardEvent({ key: "1", metaKey: true });
  assert.deepEqual(tabCommandFor(tabShortcut, "mac"), { kind: "select", index: 0 });
  assert.equal(macTerminalEditingInputFor(tabShortcut, "mac", "shell"), null);

  const fontShortcut = keyboardEvent({ key: "=", metaKey: true });
  assert.equal(terminalFontCommandFor(fontShortcut, "mac"), "increase");
  assert.equal(macTerminalEditingInputFor(fontShortcut, "mac", "shell"), null);
});

test("Ctrl+Tab switches tabs forward and backward on every platform", () => {
  for (const platform of ["mac", "linux", "windows"] as const) {
    assert.deepEqual(tabCommandFor(keyboardEvent({ key: "Tab", ctrlKey: true }), platform), { kind: "next" });
    assert.deepEqual(tabCommandFor(keyboardEvent({ key: "Tab", ctrlKey: true, shiftKey: true }), platform), { kind: "previous" });
    for (const modifiers of [{}, { shiftKey: true }, { metaKey: true }, { ctrlKey: true, altKey: true }, { ctrlKey: true, metaKey: true }]) {
      assert.equal(tabCommandFor(keyboardEvent({ key: "Tab", ...modifiers }), platform), null);
    }
    assert.equal(tabCommandFor(keyboardEvent({ key: "F6" }), platform), null);
  }
});
