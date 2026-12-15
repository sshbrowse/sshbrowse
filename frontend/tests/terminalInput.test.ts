import assert from "node:assert/strict";
import test from "node:test";
import { keyboardEvent } from "./keyboard.ts";

import {
  boundedPreview,
  formatDroppedPaths,
  handleMacTerminalEditing,
  handleShiftEnter,
  macTerminalEditingInputFor,
  maximumDroppedPathBytes,
  isTerminalTargetCurrent,
  logicalLineCount,
  splitTerminalInput,
  terminalPasteRequiresConfirmation,
  terminalRightClickAction,
  utf8ByteLength,
} from "../src/lib/terminalInput.ts";

test("splits adjacent terminal replies without changing input order", () => {
  const colorReply = "\x1b]11;rgb:1919/1e1e/2121\x1b\\";
  const cursorReply = "\x1b[6;1R";

  assert.deepEqual(splitTerminalInput(`echo${colorReply}${cursorReply} ok\r`), [
    { input: "echo", mirrorToBroadcast: true },
    { input: colorReply, mirrorToBroadcast: false },
    { input: cursorReply, mirrorToBroadcast: false },
    { input: " ok\r", mirrorToBroadcast: true },
  ]);
});

test("does not misclassify an ordinary escape sequence before a reply", () => {
  const colorReply = "\x1b]11;rgb:1919/1e1e/2121\x1b\\";

  assert.deepEqual(splitTerminalInput(`\x1b[A${colorReply}`), [
    { input: "\x1b[A", mirrorToBroadcast: true },
    { input: colorReply, mirrorToBroadcast: false },
  ]);
});

function createInputRecorder() {
  const receivedBytes: number[] = [];
  return {
    receivedBytes,
    send(input: string) {
      receivedBytes.push(...new TextEncoder().encode(input));
    },
  };
}

test("Shift+Enter sends one LF on keydown and consumes the other phases", () => {
  const recorder = createInputRecorder();
  for (const type of ["keydown", "keypress", "keyup"]) {
    const event = keyboardEvent({ type, shiftKey: true });
    assert.equal(handleShiftEnter(event, recorder.send), false, type);
    assert.equal(event.defaultPrevented, true, type);
    assert.deepEqual(recorder.receivedBytes, [0x0a], type);
  }
});

for (const [name, keys] of [
  ["Enter", {}],
  ["Ctrl+Shift+Enter", { shiftKey: true, ctrlKey: true }],
  ["Option+Shift+Enter", { shiftKey: true, altKey: true }],
  ["Command+Shift+Enter", { shiftKey: true, metaKey: true }],
  ["paste input", { type: "input", key: "" }],
] as const) {
  test(`Shift+Enter handling leaves ${name} alone`, () => {
    const event = keyboardEvent(keys);
    assert.equal(handleShiftEnter(event, () => assert.fail("unexpected terminal input")), true);
    assert.equal(event.defaultPrevented, false);
  });
}

test("encodes Command arrows as xterm Home/End and Option arrows as Meta words", () => {
  const cases = [
    { key: "ArrowLeft", metaKey: true, want: [0x1b, 0x4f, 0x48] },
    { key: "ArrowRight", metaKey: true, want: [0x1b, 0x4f, 0x46] },
    { key: "Backspace", metaKey: true, want: [0x15] },
    { key: "ArrowLeft", altKey: true, want: [0x1b, 0x62] },
    { key: "ArrowRight", altKey: true, want: [0x1b, 0x66] },
    { key: "Backspace", altKey: true, want: [0x1b, 0x7f] },
  ];

  for (const { want, ...overrides } of cases) {
    const recorder = createInputRecorder();
    const event = keyboardEvent(overrides);

    assert.equal(handleMacTerminalEditing(event, recorder.send, "mac", "shell"), false, JSON.stringify(overrides));
    assert.equal(event.defaultPrevented, true, JSON.stringify(overrides));
    assert.deepEqual(recorder.receivedBytes, want, JSON.stringify(overrides));
  }
});

test("keeps remote Command arrow bytes unchanged", () => {
  assert.equal(macTerminalEditingInputFor(keyboardEvent({ key: "ArrowLeft", metaKey: true }), "mac", "ssh"), "\x01");
  assert.equal(macTerminalEditingInputFor(keyboardEvent({ key: "ArrowRight", metaKey: true }), "mac", "ssh"), "\x05");
});

test("uses Ctrl+W for macOS SFTP Option+Backspace", () => {
  const recorder = createInputRecorder();
  const event = keyboardEvent({ key: "Backspace", altKey: true });

  assert.equal(handleMacTerminalEditing(event, recorder.send, "mac", "sftp"), false);
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(recorder.receivedBytes, [0x17]);
  assert.equal(macTerminalEditingInputFor(event, "mac", "ssh"), "\x1b\x7f");
});

test("consumes all matching event phases without duplicating input, while retaining repeat", () => {
  const recorder = createInputRecorder();
  for (const phase of [{ type: "keydown" }, { type: "keypress" }, { type: "keyup" }, { type: "keydown", repeat: true }]) {
    const event = keyboardEvent({ key: "ArrowLeft", altKey: true, ...phase });
    assert.equal(handleMacTerminalEditing(event, recorder.send, "mac", "shell"), false, JSON.stringify(phase));
    assert.equal(event.defaultPrevented, true, JSON.stringify(phase));
  }
  assert.deepEqual(recorder.receivedBytes, [0x1b, 0x62, 0x1b, 0x62]);
});

test("gates macOS editing on platform, composition, and exact modifiers", () => {
  for (const keys of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
    const event = keyboardEvent({ key: "ArrowLeft", altKey: true, ...keys });
    assert.equal(macTerminalEditingInputFor(event, "mac", "shell"), null, JSON.stringify(keys));
    assert.equal(event.defaultPrevented, false, JSON.stringify(keys));
  }

  for (const platform of ["linux", "windows"] as const) {
    const event = keyboardEvent({ key: "ArrowLeft", metaKey: true });
    assert.equal(macTerminalEditingInputFor(event, platform, "shell"), null);
    assert.equal(handleMacTerminalEditing(event, () => assert.fail("must not emit"), platform, "shell"), true);
  }
});

test("requires confirmation for multiline terminal pastes", () => {
  assert.equal(terminalPasteRequiresConfirmation("docker ps"), false);
  assert.equal(terminalPasteRequiresConfirmation("é".repeat(5000)), false);
  assert.equal(terminalPasteRequiresConfirmation("echo one\necho two"), true);
  assert.equal(terminalPasteRequiresConfirmation("echo one\r\necho two"), true);
});

test("counts mixed terminal line endings without changing their meaning", () => {
  assert.equal(logicalLineCount(""), 0);
  assert.equal(logicalLineCount("a\r\nb\rc\nd\r\n"), 5);
});

test("counts UTF-8 bytes like TextEncoder, including malformed surrogates", () => {
  for (const value of ["", "plain text", "é中😀", "\ud800", "\udc00", "\ud800A", "A\udc00", "\ud800\udc00"]) {
    assert.equal(utf8ByteLength(value), new TextEncoder().encode(value).byteLength, JSON.stringify(value));
  }
});

test("limits paste previews by Unicode characters", () => {
  assert.equal(boundedPreview("a😀é", 3), "a😀é");
  assert.equal(boundedPreview("a😀éz", 3), "a😀…");
  assert.equal(boundedPreview("😀".repeat(241), 240), `${"😀".repeat(239)}…`);
});

test("does not approve a delayed paste for a changed process instance", () => {
  const target = { sessionId: 7, processInstanceId: 42 };
  assert.equal(isTerminalTargetCurrent(target, 7, 42), true);
  assert.equal(isTerminalTargetCurrent(target, 7, 43), false);
  assert.equal(isTerminalTargetCurrent(target, 8, 42), false);
  assert.equal(isTerminalTargetCurrent({ sessionId: 7, processInstanceId: null }, 7, null), true);
});

test("leaves existing Control editing and application-owned Command input untouched", () => {
  for (const key of ["a", "e", "u", "w", "k"]) {
    assert.equal(macTerminalEditingInputFor(keyboardEvent({ key, ctrlKey: true }), "mac", "shell"), null, `Ctrl+${key}`);
  }
  assert.equal(macTerminalEditingInputFor(keyboardEvent({ key: "c", metaKey: true }), "mac", "shell"), null);
  const input = keyboardEvent({ key: "ArrowLeft", metaKey: true, type: "input" });
  assert.equal(macTerminalEditingInputFor(input, "mac", "shell"), null);
});

test("right-click paste leaves mouse reporting and closed terminals alone", () => {
  assert.equal(terminalRightClickAction("none", false, false, true), "menu");
  assert.equal(terminalRightClickAction("none", false, true, true), "paste");
  assert.equal(terminalRightClickAction("none", false, true, false), "menu");
  assert.equal(terminalRightClickAction("any", false, true, true), "terminal");
  assert.equal(terminalRightClickAction("any", true, true, true), "menu");
  assert.equal(terminalRightClickAction("none", true, true, true), "menu");
});

test("quotes multiple shell paths without adding command input", () => {
  assert.equal(
    formatDroppedPaths(
      ["/tmp/space name", "/tmp/quote'name", "/tmp/back\\slash"],
      "shell",
    ),
    "'/tmp/space name' '/tmp/quote'\\''name' '/tmp/back\\slash'",
  );
});

test("quotes sftp paths using its own parser syntax", () => {
  assert.equal(
    formatDroppedPaths(
      ["/tmp/space name", "/tmp/quote'name", '/tmp/quote"name', "/tmp/back\\slash", "/tmp/file[*]?"],
      "sftp",
    ),
    '"/tmp/space name" "/tmp/quote\'name" "/tmp/quote\\"name" "/tmp/back\\\\slash" "/tmp/file[*]?"',
  );
});

test("quotes Windows PowerShell paths and accepts drive and UNC roots", () => {
  assert.equal(
    formatDroppedPaths(["C:\\Users\\Core User\\notes.txt", "\\\\server\\Share\\O'Brien.txt"], "powershell"),
    "'C:\\Users\\Core User\\notes.txt' '\\\\server\\Share\\O''Brien.txt'",
  );
});

test("SFTP accepts Windows local paths while an SSH shell rejects them", () => {
  assert.equal(
    formatDroppedPaths(["C:\\Users\\Core User\\notes.txt"], "sftp"),
    String.raw`"C:\\Users\\Core User\\notes.txt"`,
  );
  for (const path of ["C:\\Users\\Core User\\notes.txt", "\\\\server\\Share\\notes.txt"]) {
    assert.throws(() => formatDroppedPaths([path], "shell"), /remote shell is unknown/);
  }
});

test("rejects the whole drop when any path contains terminal controls or is relative", () => {
  for (const syntax of ["shell", "sftp"] as const) {
    for (const invalid of ["report.txt", "/tmp/line\nfeed", "/tmp/tab\tfile", "/tmp/escape\x1b", "/tmp/csi\u009b"]) {
      assert.throws(() => formatDroppedPaths(["/tmp/ok", invalid], syntax), /absolute.*control/);
    }
  }
});

test("bounds quoted UTF-8 input including separators and quote expansion", () => {
  assert.equal(formatDroppedPaths([], "shell"), "");
  const fits = "/" + "a".repeat(maximumDroppedPathBytes - 3);
  assert.equal(new TextEncoder().encode(formatDroppedPaths([fits], "shell")).byteLength, maximumDroppedPathBytes);
  assert.throws(() => formatDroppedPaths([fits, "/another"], "shell"), /16 KB/);
  assert.throws(() => formatDroppedPaths(["/" + "é".repeat(maximumDroppedPathBytes / 2)], "sftp"), /16 KB/);
  assert.throws(() => formatDroppedPaths(["/" + "'".repeat(maximumDroppedPathBytes / 3)], "shell"), /16 KB/);
});
