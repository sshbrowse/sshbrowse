import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import {
  broadcastDeliverySkippedError,
  broadcastDeliveryUnknownError,
  broadcastCommandError,
  broadcastCommandLineCount,
  broadcastRecipients,
  createBroadcastSender,
  maximumBroadcastCommandBytes,
  normalizeBroadcastCommand,
  placeNewSession,
} from "../src/lib/routing.ts";
import { sessionDisplayLabels } from "../src/lib/tabs.ts";
import { localSession, session } from "./connections.ts";

test("tiling can start from an empty window", () => {
  const first = placeNewSession([], null, 1, true, 10);
  assert.deepEqual(first.tabs, [{ id: 10, kind: "session", sessionId: 1 }]);
  assert.equal(first.activeId, 10);
});

test("broadcast includes every live terminal in the current tab", () => {
  const sessions = [
    session(1, "web", "live", 101),
    session(2, "web", "closed", null),
    session(3, "db", "connecting", 103),
    session(4, "cache", "live", 104),
    session(5, "logs", "live", 105),
    session(6, "starting", "live", null),
  ];
  const tabs = [
    { id: 10, kind: "workspace" as const, sessionIds: [1, 2, 3, 4, 6], selectedSessionId: 1 },
    { id: 11, kind: "session" as const, sessionId: 5 },
  ];

  assert.deepEqual(broadcastRecipients(sessions, tabs[0]), [
    { logicalSessionId: 1, processInstanceId: 101, label: "web (1)" },
    { logicalSessionId: 4, processInstanceId: 104, label: "cache" },
  ]);
  assert.deepEqual(broadcastRecipients(sessions, tabs[1]).map((recipient) => recipient.label), ["logs"]);
  assert.deepEqual(broadcastRecipients(sessions, null), []);
});

test("duplicate local terminals are numbered by session ID and broadcast in pane order", () => {
  const sessions = [
    localSession(30, "live", 130),
    localSession(10, "live", 110),
    localSession(20, "live", 120),
  ];
  const tabs = [
    { id: 11, kind: "session" as const, sessionId: 30 },
    { id: 12, kind: "workspace" as const, sessionIds: [20, 10], selectedSessionId: 10 },
  ];
  const labels = sessionDisplayLabels(sessions);

  assert.deepEqual(broadcastRecipients(sessions, tabs[0], labels), [
    { logicalSessionId: 30, processInstanceId: 130, label: "Local terminal (3)" },
  ]);
  assert.deepEqual(broadcastRecipients(sessions, tabs[1], labels), [
    { logicalSessionId: 20, processInstanceId: 120, label: "Local terminal (2)" },
    { logicalSessionId: 10, processInstanceId: 110, label: "Local terminal (1)" },
  ]);
});

test("a send uses its process-instance snapshot and reports partial failures", async () => {
  const sessions = [session(1, "web", "live", 101), session(2, "db", "live", 102)];
  const tabs = [{ id: 10, kind: "workspace" as const, sessionIds: [1, 2], selectedSessionId: 1 }];
  const snapshot = broadcastRecipients(sessions, tabs[0]);
  sessions[0].processInstanceId = 201;
  const writes: Array<{ id: number; data: string }> = [];
  const sender = createBroadcastSender(async (id, data) => {
    writes.push({ id, data });
    if (id === 102) {
      throw new Error("session closed");
    }
  });
  const deliveries = await sender.send(snapshot, "uptime");

  assert.deepEqual(writes, [{ id: 101, data: "uptime\r" }, { id: 102, data: "uptime\r" }]);
  assert.equal(deliveries[0].error, null);
  assert.match(deliveries[1].error ?? "", /session closed/);
});

test("delivery results retain labels captured before duplicate compaction", async () => {
  const initialSessions = [
    session(1, "web", "live", 101),
    session(2, "web", "live", 102),
  ];
  const tabs = [
    { id: 10, kind: "workspace" as const, sessionIds: [1, 2], selectedSessionId: 2 },
  ];
  const initialLabels = sessionDisplayLabels(initialSessions);
  const snapshot = broadcastRecipients(initialSessions, tabs[0], initialLabels);
  assert.equal(snapshot[1].label, "web (2)");

  const currentSessions = [initialSessions[1]];
  const currentLabels = sessionDisplayLabels(currentSessions);
  assert.equal(broadcastRecipients(currentSessions, tabs[0], currentLabels)[0].label, "web");

  const sender = createBroadcastSender(async () => {});
  const deliveries = await sender.send(snapshot, "uptime");
  assert.equal(deliveries[1].label, "web (2)");
});

function recipientsForBatch(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    logicalSessionId: index,
    processInstanceId: 100 + index,
    label: `session ${index}`,
  }));
}

test("broadcast writes have bounded concurrency", async () => {
  const batch = Promise.withResolvers<void>();
  let activeWrites = 0;
  let peakWrites = 0;
  const sender = createBroadcastSender(async () => {
    activeWrites++;
    peakWrites = Math.max(peakWrites, activeWrites);
    await batch.promise;
    activeWrites--;
  });
  const sending = sender.send(recipientsForBatch(12), "date");
  await setImmediate();
  batch.resolve();
  const deliveries = await sending;
  assert.equal(peakWrites, 4);
  assert.deepEqual(deliveries.map((delivery) => delivery.error), Array(12).fill(null));
});

test("a deadline reports issued writes as unknown and queued recipients as skipped", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const recipients = recipientsForBatch(6);
  const batch = Promise.withResolvers<void>();
  const write = context.mock.fn(() => batch.promise);
  const sender = createBroadcastSender(write, { deadlineMs: 10 });

  const sending = sender.send(recipients, "date");
  context.mock.timers.tick(10);
  const deliveries = await sending;

  assert.equal(write.mock.callCount(), 4);
  assert.deepEqual(deliveries.map((delivery) => delivery.error), [
    broadcastDeliveryUnknownError,
    broadcastDeliveryUnknownError,
    broadcastDeliveryUnknownError,
    broadcastDeliveryUnknownError,
    broadcastDeliverySkippedError,
    broadcastDeliverySkippedError,
  ]);
  assert.equal(sender.isBusy(), true);

  batch.resolve();
  await setImmediate();
  assert.equal(sender.isBusy(), false);
});

test("a new batch cannot add writes while an earlier batch is unresolved", async (context) => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const recipients = [{ logicalSessionId: 1, processInstanceId: 301, label: "session" }];
  const pending = Promise.withResolvers<void>();
  const write = context.mock.fn(() => pending.promise);
  const sender = createBroadcastSender(write, { deadlineMs: 10 });

  const firstSend = sender.send(recipients, "first");
  context.mock.timers.tick(10);
  const firstDeliveries = await firstSend;
  assert.equal(firstDeliveries[0].error, broadcastDeliveryUnknownError);
  await assert.rejects(sender.send(recipients, "second"), /still finishing/);
  assert.equal(write.mock.callCount(), 1);
  assert.equal(sender.isBusy(), true);

  pending.resolve();
  await setImmediate();
  assert.equal(sender.isBusy(), false);

  const finalDeliveries = await sender.send(recipients, "third");
  assert.equal(finalDeliveries[0].error, null);
  assert.equal(write.mock.callCount(), 2);
});

test("normalizes command blocks to terminal Enter semantics", () => {
  assert.equal(normalizeBroadcastCommand("echo one"), "echo one\r");
  assert.equal(normalizeBroadcastCommand("echo one\necho two"), "echo one\recho two\r");
  assert.equal(normalizeBroadcastCommand("echo one\r\necho two"), "echo one\recho two\r");
  assert.equal(normalizeBroadcastCommand("echo one\recho two"), "echo one\recho two\r");
  assert.equal(normalizeBroadcastCommand("echo one\necho two\n"), "echo one\recho two\r");
  assert.equal(normalizeBroadcastCommand("echo one\n\necho three"), "echo one\r\recho three\r");
  assert.equal(normalizeBroadcastCommand("echo one\n\n"), "echo one\r");
  assert.equal(broadcastCommandLineCount("echo one\n\necho three"), 3);
});

test("command validation accepts multiline blocks but rejects staged controls and oversized UTF-8 input", () => {
  assert.equal(broadcastCommandError("one\ntwo"), null);
  assert.match(broadcastCommandError("   \t") ?? "", /Enter a command/);
  assert.match(broadcastCommandError("one\ttwo") ?? "", /control characters/);
  assert.match(broadcastCommandError("printf '\u001b'") ?? "", /control characters/);
  assert.match(broadcastCommandError("é".repeat(maximumBroadcastCommandBytes)) ?? "", /16 KB/);
  assert.equal(broadcastCommandError("echo ready"), null);
});

test("a multiline command sender writes one terminal Enter per command block", async () => {
  const writes: Array<{ id: number; data: string }> = [];
  const sender = createBroadcastSender(async (id, data) => {
    writes.push({ id, data });
  });
  await sender.send([{ logicalSessionId: 1, processInstanceId: 101, label: "session" }], "echo one\necho two\n");
  assert.deepEqual(writes, [{ id: 101, data: "echo one\recho two\r" }]);
});
