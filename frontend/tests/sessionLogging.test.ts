import assert from "node:assert/strict";
import test from "node:test";
import {
  canApplyLoggingResult,
  createRequestGeneration,
  runLatestRequest,
  recordingTargetForMenu,
} from "../src/lib/sessionLogging.ts";

test("late logging RPC results cannot replace a newer event or another process state", () => {
  assert.equal(canApplyLoggingResult(42, 42, 7, 7), true);
  assert.equal(canApplyLoggingResult(42, 42, 7, 8), false);
  assert.equal(canApplyLoggingResult(41, 42, 7, 7), false);
  assert.equal(canApplyLoggingResult(42, null, 7, 7), false);
});

for (const outcome of ["success", "failure"]) {
  test(`a save supersedes a pending logging load and its finalizer on ${outcome}`, async () => {
    const requests = createRequestGeneration();
    const load = Promise.withResolvers<string>();
    const calls: string[] = [];
    const handlers = {
      onSuccess: (value: string) => { calls.push(value); },
      onError: (error: unknown) => { calls.push(`error: ${error}`); },
      onFinally: () => { calls.push("finished"); },
    };
    const pending = runLatestRequest(requests, requests.next(), () => load.promise, handlers);
    await runLatestRequest(requests, requests.next(), async () => "saved settings", handlers);
    assert.deepEqual(calls, ["saved settings", "finished"]);

    if (outcome === "success") load.resolve("stale settings");
    else load.reject(new Error("stale load failed"));
    await pending;
    assert.deepEqual(calls, ["saved settings", "finished"]);
  });
}

test("closing Settings suppresses a late logging error and finalizer", async () => {
  const requests = createRequestGeneration();
  const load = Promise.withResolvers<string>();
  const pending = runLatestRequest(requests, requests.next(), () => load.promise, {
    onSuccess: () => assert.fail("unexpected result"),
    onError: () => assert.fail("stale error"),
    onFinally: () => assert.fail("stale finalizer"),
  });
  requests.invalidate();
  load.reject(new Error("closed page load failed"));
  await pending;
});

const recordingSessions = [
  { id: 1, loggingControl: { target: "1:11", canStart: true, canStop: false } },
  { id: 2, loggingControl: { target: "2:22", canStart: false, canStop: true } },
  { id: 3, loggingControl: { target: "3:33", canStart: false, canStop: false } },
  { id: 4 },
];

test("Shell recording actions use the selected session and the requested action", () => {
  assert.equal(recordingTargetForMenu(recordingSessions, 1, undefined, true), "1:11");
  assert.equal(recordingTargetForMenu(recordingSessions, 2, null, false), "2:22");
  assert.equal(recordingTargetForMenu(recordingSessions, 1, undefined, false), null);
  assert.equal(recordingTargetForMenu(recordingSessions, 2, undefined, true), null);
  assert.equal(recordingTargetForMenu(recordingSessions, null, undefined, true), null);
});

test("a recording context menu targets its own session regardless of selection", () => {
  assert.equal(recordingTargetForMenu(recordingSessions, 1, "2:22", false), "2:22");
  assert.equal(recordingTargetForMenu(recordingSessions, 2, "1:11", true), "1:11");
  assert.equal(recordingTargetForMenu(recordingSessions, 1, "2:22", true), null);
});

test("recording menus reject stale processes, closed or busy sessions, and malformed targets", () => {
  for (const target of ["1:10", "5:55", "3:33", "", 1, {}, ["1:11"]]) {
    assert.equal(recordingTargetForMenu(recordingSessions, 1, target, true), null);
    assert.equal(recordingTargetForMenu(recordingSessions, 1, target, false), null);
  }
  assert.equal(recordingTargetForMenu(recordingSessions, 4, undefined, true), null);
});
