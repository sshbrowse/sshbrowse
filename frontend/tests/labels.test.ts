import assert from "node:assert/strict";
import test from "node:test";

import { sessionDisplayLabel, sessionDisplayLabels } from "../src/lib/tabs.ts";
import { localSession, session } from "./connections.ts";

test("unique SSH, SFTP, and local sessions keep distinct base labels", () => {
  const labels = sessionDisplayLabels([
    session(3, "build"),
    { ...session(8, "build"), command: "sftp" },
    localSession(12),
  ]);

  assert.deepEqual([...labels.entries()], [
    [3, "build"],
    [8, "build (sftp)"],
    [12, "Local terminal"],
  ]);
});

test("literal numbered names are qualified when they collide with generated labels", () => {
  const labels = sessionDisplayLabels([
    localSession(20),
    session(5, "Local terminal (1)"),
    localSession(8),
  ]);

  assert.equal(labels.get(8), "Local terminal (1) [#8]");
  assert.equal(labels.get(5), "Local terminal (1) [#5]");
  assert.equal(labels.get(20), "Local terminal (2)");
  assert.equal(new Set(labels.values()).size, labels.size);
});

test("literal names occupying successive qualifiers stay distinct", () => {
  const sessions = [
    session(1, "a"),
    session(2, "a"),
    session(3, "a (1)"),
    session(4, "a (1) [#1]"),
  ];
  assert.deepEqual([...sessionDisplayLabels(sessions)], [
    [1, "a (1) [#1.2]"],
    [2, "a (2)"],
    [3, "a (1) [#3]"],
    [4, "a (1) [#1]"],
  ]);

  sessions.push(session(5, "a (1) [#1.2]"));
  const labels = sessionDisplayLabels(sessions);
  assert.equal(labels.get(1), "a (1) [#1.3]");
  assert.equal(labels.get(3), "a (1) [#3]");
  assert.equal(new Set(labels.values()).size, labels.size);
});

test("long and closed sessions are included, while missing IDs get safe unique fallbacks", () => {
  const longName = "host-" + "x".repeat(240);
  const labels = sessionDisplayLabels([
    session(4, longName, "closed", null),
    localSession(9, "closed", null),
  ]);

  assert.equal(labels.get(4), longName);
  assert.equal(labels.get(9), "Local terminal");
  assert.equal(sessionDisplayLabel(labels, 77), "Session [#77]");
  assert.equal(sessionDisplayLabel(labels, 78), "Session [#78]");
});
