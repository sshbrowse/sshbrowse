import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

import {
  createLiveBroadcastWriter,
  pasteClipboardForBroadcastGeneration,
  liveBroadcastPasteError,
  liveBroadcastPasteGenerationError,
  liveBroadcastSnapshotInvalidationReason,
  liveBroadcastStartError,
  type LiveBroadcastPasteState,
} from "../src/lib/liveBroadcast.ts";
import type { BroadcastSnapshot } from "../src/lib/routing.ts";
import type { SessionStatus } from "../src/lib/tabs.ts";

function target(logicalSessionId: number, processInstanceId: number): BroadcastSnapshot {
  return { logicalSessionId, processInstanceId, label: `session ${logicalSessionId}` };
}

function liveSession(id: number, processInstanceId: number, status: SessionStatus = "live") {
  return { id, processInstanceId, status };
}

const snapshot = [target(1, 101), target(2, 102)];

test("live broadcast requires two live targets and includes focus", () => {
  assert.match(liveBroadcastStartError(snapshot.slice(0, 1), 1) ?? "", /at least two/);
  assert.match(liveBroadcastStartError(snapshot, 3) ?? "", /Focus a live terminal/);
  assert.equal(liveBroadcastStartError(snapshot, 1), null);
});

test("snapshot validity preserves process-instance identity", () => {
  const sessions = [liveSession(1, 101), liveSession(2, 102)];

  assert.equal(liveBroadcastSnapshotInvalidationReason(snapshot, sessions, 1), null);
  assert.match(
    liveBroadcastSnapshotInvalidationReason(snapshot, [liveSession(1, 201), sessions[1]], 1) ?? "",
    /changed process instances/,
  );
  assert.match(
    liveBroadcastSnapshotInvalidationReason(snapshot, [liveSession(1, 101, "closed"), sessions[1]], 1) ?? "",
    /no longer live/,
  );
  assert.match(liveBroadcastSnapshotInvalidationReason(snapshot, [sessions[0]], 1) ?? "", /disappeared/);
});

test("focus within the snapshot is allowed but focus outside stops it", () => {
  const sessions = [liveSession(1, 101), liveSession(2, 102)];

  assert.equal(liveBroadcastSnapshotInvalidationReason(snapshot, sessions, 2), null);
  assert.match(
    liveBroadcastSnapshotInvalidationReason(snapshot, [...sessions, liveSession(3, 103)], 3) ?? "",
    /focus moved outside/,
  );
});

test("a paced line reports delivery only after every broadcast write settles", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const controller = new AbortController();
  const writes: number[] = [];
  const writer = createLiveBroadcastWriter(
    snapshot,
    async (id) => {
      writes.push(id);
      if (id === 102) await promise;
    },
    () => assert.fail("writer should not stop"),
  );
  const delivery = writer.writePasteLine("first", controller.signal);
  let delivered = false;
  void delivery.then(() => { delivered = true; });
  const queued = writer.writePasteLine("second", controller.signal);
  await setImmediate();
  controller.abort();
  resolve();
  assert.equal(delivered, false, "delivery must wait for process 102");
  assert.equal(await delivery, true);
  assert.equal(await queued, false);
  assert.deepEqual(writes, [101, 102]);
});

test("source-only replies stay ordered with mirrored control and escape bytes", async () => {
  const rawInput = "\x03\x1b[1;5C\x7f\t\r";
  const writes: Array<{ processInstanceId: number; input: string }> = [];
  const writer = createLiveBroadcastWriter(
    snapshot,
    async (processInstanceId, input) => { writes.push({ processInstanceId, input }); },
    () => assert.fail("writer should not stop"),
  );

  writer.enqueue("typed");
  writer.enqueue(rawInput);
  writer.enqueueTo(101, "reply");
  writer.enqueue("after");
  await setImmediate();

  assert.deepEqual(writes, [
    { processInstanceId: 101, input: "typed" },
    { processInstanceId: 102, input: "typed" },
    { processInstanceId: 101, input: rawInput },
    { processInstanceId: 102, input: rawInput },
    { processInstanceId: 101, input: "reply" },
    { processInstanceId: 101, input: "after" },
    { processInstanceId: 102, input: "after" },
  ]);
});

test("a write failure stops the writer and names its target", async () => {
  const writes: Array<{ processInstanceId: number; input: string }> = [];
  const stops: string[] = [];
  const writer = createLiveBroadcastWriter(
    snapshot,
    async (processInstanceId, input) => {
      writes.push({ processInstanceId, input });
      if (processInstanceId === 102) throw new Error("closed");
    },
    (reason) => stops.push(reason),
  );

  writer.enqueue("one");
  writer.enqueue("two");
  await setImmediate();

  assert.equal(writer.isStopped(), true);
  assert.match(stops[0] ?? "", /session 2/);
  assert.match(stops[0] ?? "", /diverged/);
  assert.deepEqual(writes, [
    { processInstanceId: 101, input: "one" },
    { processInstanceId: 102, input: "one" },
  ]);
});

test("a hung target write times out and stops broadcasting", async () => {
  const { promise: stopped, resolve: reportStop } = Promise.withResolvers<string>();
  const writer = createLiveBroadcastWriter(
    snapshot,
    async (processInstanceId) => {
      if (processInstanceId === 102) {
        await new Promise<void>(() => {});
      }
    },
    reportStop,
    { writeTimeoutMs: 5 },
  );

  writer.enqueue("input");
  const reason = await stopped;

  assert.equal(writer.isStopped(), true);
  assert.match(reason, /session 2 failed: target write timed out/);
  assert.match(reason, /diverged/);
});

for (const cause of ["manual stop", "queue overflow"]) {
  test(`${cause} discards queued input while a write is in flight`, async (context) => {
    const issued = Promise.withResolvers<void>();
    context.after(() => issued.resolve());
    const writes: string[] = [];
    const stops: string[] = [];
    const writer = createLiveBroadcastWriter(
      [target(1, 101)],
      (_id, input) => {
        writes.push(input);
        return issued.promise;
      },
      (reason) => stops.push(reason),
      { maximumQueuedBytes: 4 },
    );

    writer.enqueue("sent");
    await setImmediate();
    assert.deepEqual(writes, ["sent"]);
    assert.equal(writer.enqueue("abc"), true);
    if (cause === "manual stop") {
      writer.stop();
      assert.deepEqual(stops, []);
    } else {
      assert.equal(writer.enqueue("de"), false);
      assert.match(stops[0] ?? "", /queue exceeded/);
    }
    assert.equal(writer.isStopped(), true);
    assert.equal(writer.pendingBytes(), 0);
    assert.equal(writer.enqueue("x"), false);
    issued.resolve();
    await setImmediate();
    assert.deepEqual(writes, ["sent"]);
  });
}

test("stale broadcast paste is rejected after a process change", () => {
  const sessions = [liveSession(1, 201), liveSession(2, 102)];

  assert.match(
    liveBroadcastPasteError(snapshot, sessions, 1, 1, 101, 2) ?? "",
    /changed process instances/,
  );
  assert.equal(liveBroadcastPasteError(snapshot, [liveSession(1, 101), liveSession(2, 102)], 1, 1, 101, 2), null);
});

test("paste confirmation checks generation even when the recipient count is unchanged", () => {
  // A -> B changes twice: stopping A and starting B. Equal recipient counts do not make A's paste valid for B.
  const broadcastB = [target(1, 101), target(3, 103)];
  assert.equal(
    liveBroadcastPasteError(broadcastB, [liveSession(1, 101), liveSession(3, 103)], 1, 1, 101, 2),
    null,
  );
  assert.match(liveBroadcastPasteGenerationError(4, 6) ?? "", /broadcast changed/);
  assert.equal(liveBroadcastPasteGenerationError(9, 9), null);
});

for (const [scenario, before, after, accepted] of [
  ["same size, different broadcast", { generation: 4, recipientCount: 2 }, { generation: 6, recipientCount: 2 }, false],
  ["broadcast started", { generation: 8, recipientCount: null }, { generation: 9, recipientCount: 2 }, false],
  ["unchanged broadcast", { generation: 9, recipientCount: 2 }, { generation: 9, recipientCount: 2 }, true],
] as const) {
  test(`clipboard read while broadcasting: ${scenario}`, async (t) => {
    let state: LiveBroadcastPasteState = before;
    const clipboard = Promise.withResolvers<string>();
    const paste = t.mock.fn();
    const reject = t.mock.fn();
    const pending = pasteClipboardForBroadcastGeneration(() => clipboard.promise, () => state, paste, reject);
    state = after;
    clipboard.resolve("clipboard contents");
    await pending;

    assert.deepEqual(paste.mock.calls.map((call) => call.arguments), accepted ? [["clipboard contents", before]] : []);
    assert.deepEqual(reject.mock.calls.map((call) => call.arguments), accepted ? [] : [[before, after]]);
  });
}

test("stop cancels a chunk between drain and backend write microtasks", async () => {
  const writes: string[] = [];
  const writer = createLiveBroadcastWriter(
    snapshot,
    async (_id, input) => { writes.push(input); },
    () => {},
  );
  writer.enqueue("not yet issued");
  // Drain runs first and schedules backend writes behind this continuation.
  await Promise.resolve();
  writer.stop();
  await setImmediate();
  assert.deepEqual(writes, []);
  assert.equal(writer.pendingBytes(), 0);
});
