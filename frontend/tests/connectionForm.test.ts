import assert from "node:assert/strict";
import test from "node:test";
import { connection } from "./connections.ts";
import { connectionDialogBounds, connectionFormSections, revealInvalidConnectionField } from "../src/lib/connectionForm.ts";

const basic = connection();
const collapsed = { authentication: false, routing: false, forwarding: false, tunnels: false };

test("basic and legacy connections keep optional sections collapsed", () => {
  assert.deepEqual(connectionFormSections(basic), collapsed);
  const legacy = connection({ localForwards: null, remoteForwards: null, dynamicForwards: null });
  assert.deepEqual(connectionFormSections(legacy), collapsed);
});

for (const [field, value, section] of [
  ["identityFile", "~/.ssh/example", "authentication"],
  ["jumpHost", "jump.invalid", "routing"],
  ["jumpConnectionId", "saved-jump", "routing"],
  ["agentForwarding", true, "forwarding"],
  ["x11Forwarding", true, "forwarding"],
  ["localForwards", ["8080:localhost:80"], "tunnels"],
  ["remoteForwards", ["9090:localhost:90"], "tunnels"],
  ["dynamicForwards", ["1080"], "tunnels"],
] as const) {
  test(`${field} opens only the ${section} section`, () => {
    assert.deepEqual(connectionFormSections(connection({ [field]: value })), { ...collapsed, [section]: true });
  });
}

test("dialog bounds retain screen insets below and above 100% scale and on resize", () => {
  for (const [width, height] of [[1280, 900], [640, 480]]) {
    for (const scale of [0.7, 1, 1.5]) {
      const bounds = connectionDialogBounds(width, height, scale);
      assert.equal(bounds.width * scale, width - 32);
      assert.equal(bounds.height * scale, height - 32);
      assert.equal(bounds.top * scale, 16);
    }
  }
});

function validationForm({ emptySavedJump = false, invalid = true, nested = false } = {}) {
  const calls: string[] = [];
  const outer = { open: false, parentElement: null };
  const disclosure = { open: false, parentElement: nested ? { closest: () => outer } : null };
  const field = {
    value: emptySavedJump ? "" : "bad",
    validationMessage: "Invalid field value.",
    closest: () => disclosure,
    focus: () => {
      assert.equal(disclosure.open, true);
      if (nested) assert.equal(outer.open, true);
      calls.push("focus");
    },
    reportValidity: () => { calls.push("report"); return false; },
  };
  const form = {
    querySelectorAll: (selector: string) => {
      assert.equal(selector, "select[required]:not(:disabled)");
      return emptySavedJump ? [field] : [];
    },
    querySelector: (selector: string) => {
      assert.equal(selector, ":invalid");
      return invalid ? field : null;
    },
  } as unknown as HTMLFormElement;
  return { form, calls, disclosure };
}

test("invalid hidden fields open their disclosures before focus and validation reporting", () => {
  const { form, calls } = validationForm({ nested: true });
  assert.equal(revealInvalidConnectionField(form), "Invalid field value.");
  assert.deepEqual(calls, ["focus", "report"]);
});

test("an empty saved jump selection reports an actionable error even if native validity misses it", () => {
  const { form, calls } = validationForm({ emptySavedJump: true, invalid: false });
  assert.equal(revealInvalidConnectionField(form), "Choose a saved jump connection.");
  assert.deepEqual(calls, ["focus", "report"]);
});

test("a valid form leaves disclosures and focus unchanged", () => {
  const { form, calls, disclosure } = validationForm({ invalid: false });
  assert.equal(revealInvalidConnectionField(form), null);
  assert.equal(disclosure.open, false);
  assert.deepEqual(calls, []);
});
