import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import { appActions } from "./appScript.ts";
import {
  createLiveBroadcastWriter, defaultLiveBroadcastWriteTimeoutMs,
  liveBroadcastSnapshotInvalidationReason, maximumLiveBroadcastQueuedBytes,
} from "../src/lib/liveBroadcast.ts";
import { createBroadcastSender, type BroadcastDelivery } from "../src/lib/routing.ts";
import { isTerminalTargetCurrent, utf8ByteLength } from "../src/lib/terminalInput.ts";
import { sendPacedPaste, writePasteWithTimeout, type PacedPasteProgress } from "../src/lib/terminalPaste.ts";
import { createTerminalWriter } from "../src/lib/terminalWriter.ts";

const actions = appActions(
  "routeTerminalInput", "pasteTerminalLines", "updateTerminalProcess",
  "broadcastInputError", "sendBroadcastCommand", "stopLiveBroadcast",
);
const targets = Array.from({ length: 12 }, (_, i) => ({
  logicalSessionId: i + 1, processInstanceId: i + 101, label: `session ${i + 1}`,
}));
const reply = "\x1b[0n";

function setup(send: (id: number, input: string) => Promise<void> | void) {
  const calls: [number, string][] = [];
  const errors: string[] = [];
  const terminalWriter = createTerminalWriter(async (id, input) => {
    calls.push([id, input]);
    await send(id, input);
  }, (error) => errors.push(String(error)));
  const app = vm.createContext({
    Date, terminalWriter, isTerminalTargetCurrent, sendPacedPaste, writePasteWithTimeout, defaultLiveBroadcastWriteTimeoutMs,
    broadcastSender: createBroadcastSender(terminalWriter.write, { deadlineMs: 100 }),
    activePastes: new Map(), liveBroadcast: null, liveBroadcastWriter: null, liveBroadcastGeneration: 0,
    sessions: targets.map(({ logicalSessionId: id, processInstanceId }) => ({ id, processInstanceId, status: "live" })),
  });
  actions.runInContext(app);
  const route = (id: number, input: string, mirrorToBroadcast = true) =>
    app.routeTerminalInput({ sessionId: id, processInstanceId: id + 100, input, mirrorToBroadcast });
  return { app, route, calls, errors, terminalWriter };
}

test("typing and automatic replies wait for prior writes only in their own process", async () => {
  const first = Promise.withResolvers<void>();
  const { route, calls } = setup((_id, input) => input === reply ? first.promise : undefined);
  route(1, reply, false);
  route(1, "\x1b[2;1R", false);
  route(1, "a");
  route(1, "\r");
  route(2, "b");
  await setImmediate();
  assert.deepEqual(calls, [[101, reply], [102, "b"]]);
  first.resolve();
  await setImmediate();
  assert.deepEqual(calls.slice(2), [[101, "\x1b[2;1Ra\r"]]);
});

test("a broadcast rejects all recipients if one already has pending input", async () => {
  const first = Promise.withResolvers<void>();
  const { app, route, calls } = setup(() => first.promise);
  route(2, "a");
  route(2, "b");
  assert.throws(() => app.sendBroadcastCommand(targets, "test"), /pending terminal input/);
  first.resolve();
  await setImmediate();
  assert.deepEqual(calls, [[102, "a"], [102, "b"]]);
  await app.sendBroadcastCommand(targets.slice(0, 2), "test");
  assert.deepEqual(calls.slice(2), [[101, "test\r"], [102, "test\r"]]);
});

for (const expires of [false, true]) {
  test(`input waits for broadcast recipients until ${expires ? "the deadline" : "their command is sent"}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const firstFour = Promise.withResolvers<void>();
    const { app, route, calls } = setup((id) => id <= 104 ? firstFour.promise : undefined);
    const sending: Promise<BroadcastDelivery[]> = app.sendBroadcastCommand(targets, "pwd");
    route(5, "a");
    route(5, "b");
    route(12, reply, false);
    await setImmediate();
    assert.deepEqual(calls, [101, 102, 103, 104].map((id) => [id, "pwd\r"]));

    if (expires) t.mock.timers.tick(100);
    else firstFour.resolve();
    const results = await sending;
    assert.equal(results.filter((result) => !result.error).length, expires ? 0 : 12);
    firstFour.resolve();
    await setImmediate();
    const inputs = (id: number) => calls.filter(([target]) => target === id).map(([, input]) => input);
    assert.deepEqual(inputs(105), expires ? ["ab"] : ["pwd\r", "ab"]);
    assert.deepEqual(inputs(112), expires ? [reply] : ["pwd\r", reply]);
    assert.equal(calls.length, expires ? 6 : 14);
  });
}

test("a failed live write after stop reports discarded local input and drops Enter", async () => {
  const first = Promise.withResolvers<void>();
  const { app, route, calls, errors, terminalWriter } = setup(() => first.promise);
  const snapshot = targets.slice(0, 2);
  app.liveBroadcast = { snapshot };
  app.liveBroadcastWriter = createLiveBroadcastWriter(snapshot, terminalWriter.write, assert.fail);
  app.liveBroadcastWriter.enqueue("live");
  await setImmediate();
  app.stopLiveBroadcast();
  route(1, "local");
  route(1, "\r");
  first.reject(new Error("write failed"));
  await setImmediate();
  assert.deepEqual(calls, [[101, "live"], [102, "live"]]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /discarded/);
});

for (const scenario of ["during a write", "between lines", "cancel", "close", "timeout"]) {
  test(`paced paste waits for an automatic reply: ${scenario}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
    const pending = Promise.withResolvers<void>();
    const { app, route, calls } = setup((_id, input) => input === reply ? pending.promise : undefined);
    const controller = new AbortController();
    const progress: number[] = [];
    const paste: Promise<void> = app.pasteTerminalLines(101, "first\nsecond", 10, controller,
      ({ sent }: PacedPasteProgress) => progress.push(sent));
    const result = paste.then(() => null, (error) => String(error));
    if (scenario === "during a write") route(1, reply, false);
    await setImmediate();
    if (scenario !== "during a write") route(1, reply, false);
    t.mock.timers.tick(10);
    await setImmediate();
    assert.deepEqual(calls, [[101, "first\r"], [101, reply]]);

    if (scenario === "cancel") controller.abort();
    if (scenario === "close") app.updateTerminalProcess(app.sessions[0], null);
    if (controller.signal.aborted) {
      await setImmediate();
      assert.equal(app.activePastes.size, 0, "cancel must not wait for a stalled reply");
    }
    if (scenario === "timeout") {
      t.mock.timers.tick(defaultLiveBroadcastWriteTimeoutMs);
      await setImmediate();
    }
    pending.resolve();
    if (scenario === "timeout") assert.match(await result ?? "", /timed out/);
    else assert.equal(await result, null);
    await setImmediate();
    const completed = scenario === "during a write" || scenario === "between lines";
    assert.deepEqual(calls.slice(2), completed ? [[101, "second\r"]] : []);
    assert.deepEqual(progress, completed ? [0, 1, 2] : [0, 1]);
  });
}

test("a late write after timeout cannot submit a paste after discarded keystrokes", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const first = Promise.withResolvers<void>();
  const { app, route, calls } = setup(() => first.promise);
  route(1, "a");
  route(1, "b");
  t.mock.timers.tick(5_000);
  const paste = app.pasteTerminalLines(101, "line", 10, new AbortController(), () => {});
  const stopped = assert.rejects(paste, /discarded/);
  t.mock.timers.tick(5_000);
  first.resolve();
  await stopped;
  assert.deepEqual(calls, [[101, "a"]]);
});

test("a second reply cannot reset the maximum wait between paste lines", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  const { app, route, calls } = setup((_id, input) => input === reply ? first.promise : second.promise);
  route(1, reply, false);
  const paste = app.pasteTerminalLines(101, "line", 10, new AbortController(), () => {});
  const stopped = assert.rejects(paste, /timed out/);
  t.mock.timers.tick(5_000);
  route(1, "\x1b[2;1R", false);
  first.resolve();
  await setImmediate();
  t.mock.timers.tick(5_000);
  await stopped;
  second.resolve();
  await setImmediate();
  assert.deepEqual(calls, [[101, reply], [101, "\x1b[2;1R"]]);
});

test("Ctrl+C cancels a queued live paste immediately and follows the earlier write", async (t) => {
  const first = Promise.withResolvers<void>();
  t.after(() => first.resolve());
  const { app, calls, route, terminalWriter } = setup(() => first.promise);
  const snapshot = targets.slice(0, 2);
  const live = createLiveBroadcastWriter(snapshot, terminalWriter.write, assert.fail);
  Object.assign(app, {
    liveBroadcast: { snapshot }, liveBroadcastWriter: live, liveBroadcastSnapshotInvalidationReason,
    utf8ByteLength, maximumLiveBroadcastQueuedBytes, focusedSessionId: () => 1, tabs: [], activeId: 1,
  });
  live.enqueue("prior");
  await setImmediate();

  const controller = new AbortController();
  const progress: number[] = [];
  const paste = app.pasteTerminalLines(101, "line", 10, controller,
    ({ sent }: PacedPasteProgress) => progress.push(sent));
  assert.equal(live.pendingBytes(), 5);
  route(1, "\x03");
  await setImmediate();
  assert.equal(controller.signal.aborted, true);
  assert.equal(app.activePastes.size, 0);
  assert.equal(live.pendingBytes(), 1, "only Ctrl+C remains queued");
  await paste;
  assert.deepEqual(progress, [0]);

  assert.deepEqual(calls, [[101, "prior"], [102, "prior"]]);
  first.resolve();
  await setImmediate();
  assert.deepEqual(calls.slice(2), [[101, "\x03"], [102, "\x03"]]);
});

for (const cause of ["failure", "timeout", "overflow", "close"]) {
  test(`${cause} discards buffered input including Enter`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const first = Promise.withResolvers<void>();
    const send = t.mock.fn(() => first.promise);
    const report = t.mock.fn();
    const writer = createTerminalWriter(send, report);
    writer.enqueue(1, "first");
    writer.enqueue(1, cause === "overflow" ? "é".repeat(32 * 1024) : "second");
    writer.enqueue(1, "\r");
    if (cause === "close") writer.retire(1);
    if (cause === "timeout") {
      t.mock.timers.tick(10_000);
      writer.enqueue(1, "late");
    }
    if (cause === "failure") first.reject(new Error("write failed"));
    else first.resolve();
    await setImmediate();
    assert.equal(send.mock.callCount(), 1);
    assert.equal(report.mock.callCount(), cause === "close" ? 0 : 1);
    assert.equal(writer.isBusy(1), false);
  });
}
