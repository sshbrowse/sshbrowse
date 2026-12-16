import assert from "node:assert/strict";
import test from "node:test";
import { connection } from "./connections.ts";
import { connectionDialogBounds, jumpHostMatches, jumpRoute } from "../src/lib/connectionForm.ts";

test("jump search combines terms across fields, ranks exact matches first and excludes the edited host", () => {
  const edge = connection({ id: "edge", name: "Gateway 02", host: "edge.invalid", folder: "Production/Oslo", user: "ops" });
  const primary = connection({ ...edge, id: "primary", name: "Gateway", host: "gw.invalid", port: 2222 });
  const other = connection({ ...edge, id: "other", folder: "Lab/Oslo" });
  const list = [edge, other, primary];
  assert.deepEqual(jumpHostMatches(list, "other", []), [edge, primary]);
  assert.deepEqual(jumpHostMatches(list, "", ["oslo", "ops", "gateway", "prod"]), [primary, edge]);
  assert.deepEqual(jumpHostMatches(list, "", ["ops@gw.invalid:2222"]), [primary]);
  assert.deepEqual(jumpHostMatches(list, "primary", ["gw.invalid"]), []);
});

test("only the chosen jump method contributes to the saved connection", () => {
  const draft = connection({ jumpHost: "gateway.invalid", jumpConnectionId: "saved" });
  assert.deepEqual(jumpRoute("SSH config", draft), { jumpHost: "", jumpConnectionId: "" });
  assert.deepEqual(jumpRoute("Saved host", draft), { jumpHost: "", jumpConnectionId: "saved" });
  assert.deepEqual(jumpRoute("ProxyJump", draft), { jumpHost: "gateway.invalid", jumpConnectionId: "" });
});

test("dialog bounds retain screen insets below and above 100% scale and on resize", () => {
  for (const [width, height] of [[1280, 900], [640, 480]]) {
    for (const scale of [0.7, 1, 1.5]) {
      const bounds = connectionDialogBounds(width, height, scale);
      assert.equal(bounds.width * scale, width - 32);
      assert.equal(bounds.height * scale, height - 32);
    }
  }
});
