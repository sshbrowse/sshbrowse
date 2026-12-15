import assert from "node:assert/strict";
import test from "node:test";

import { isComposingKey, shouldSaveOnEnter } from "../src/lib/formKeyboard.ts";
import { keyboardEvent } from "./keyboard.ts";

for (const [name, keys, composing] of [
  ["ordinary Enter", {}, false],
  ["isComposing", { isComposing: true }, true],
  ["WebKit keyCode 229", { keyCode: 229 }, true],
] as const) {
  test(`only ordinary Enter saves a text input: ${name}`, () => {
    const event = keyboardEvent(keys);
    assert.equal(isComposingKey(event), composing);
    assert.equal(shouldSaveOnEnter(event, { kind: "input", type: "text" }), !composing);
  });
}

test("buttons, checkboxes, and textareas keep their native Enter behavior", () => {
  assert.equal(shouldSaveOnEnter(keyboardEvent(), { kind: "button" }), false);
  assert.equal(shouldSaveOnEnter(keyboardEvent(), { kind: "textarea" }), false);
  assert.equal(shouldSaveOnEnter(keyboardEvent(), { kind: "input", type: "checkbox" }), false);
});

test("Enter in a folder datalist keeps native suggestion handling", () => {
  assert.equal(shouldSaveOnEnter(keyboardEvent(), { kind: "input", type: "text", hasDatalist: true }), false);
});
