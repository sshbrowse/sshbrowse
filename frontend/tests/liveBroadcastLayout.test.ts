import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import vm from "node:vm";
import { appActions } from "./appScript.ts";
import { createLiveBroadcastWriter, liveBroadcastLayoutInvalidationReason, liveBroadcastSnapshotInvalidationReason, maximumLiveBroadcastQueuedBytes } from "../src/lib/liveBroadcast.ts";
import { detachSession, focusedSessionId, selectSession, tileTab } from "../src/lib/workspace.ts";
import { isTerminalTargetCurrent, utf8ByteLength } from "../src/lib/terminalInput.ts";
import { createTerminalWriter } from "../src/lib/terminalWriter.ts";
import type { Tab } from "../src/lib/tabs.ts";

const tabs: Tab[] = [
  { id: 10, kind: "workspace", sessionIds: [1, 2], selectedSessionId: 1 },
  { id: 20, kind: "session", sessionId: 3 },
];
const snapshot = [1, 2].map((id) => ({ logicalSessionId: id, processInstanceId: id + 100, label: `session ${id}` }));
const sessions = [1, 2, 3].map((id) => ({ id, processInstanceId: id + 100, status: "live" as const }));

const actions = appActions("activateTab", "applyTabLayout", "stopLiveBroadcast", "tileTab", "detachSession", "routeTerminalInput");

for (const [action, reason, focusedId] of [
  ["detachSession(1)", /layout changed/, 1],
  ["tileTab(20, 10)", /layout changed/, 3],
  ["activateTab(20)", /switched tabs/, 3],
] as const) {
  test(`${action} stops live input before the change, discards the queue and routes locally`, async () => {
    const writes: Array<[number, string]> = [];
    const write = async (id: number, input: string) => { writes.push([id, input]); };
    const writer = createLiveBroadcastWriter(snapshot, write, () => {});
    let currentTabs = tabs;
    let activeId = 10;
    const state = vm.createContext({
      get tabs() { return currentTabs; },
      set tabs(next: Tab[]) {
        assert.equal(writer.isStopped(), true, "writer must stop before layout assignment");
        assert.equal(writer.pendingBytes(), 0);
        currentTabs = next;
      },
      get activeId() { return activeId; },
      set activeId(next: number) {
        if (next !== activeId) assert.equal(writer.isStopped(), true, "writer must stop before tab selection");
        activeId = next;
      },
      sessions, nextTabId: 30, activePastes: new Map(),
      liveBroadcast: { snapshot }, liveBroadcastWriter: writer, liveBroadcastGeneration: 1, liveBroadcastError: "",
      liveBroadcastLayoutInvalidationReason, liveBroadcastSnapshotInvalidationReason,
      detachSessionState: detachSession, tileTabState: tileTab,
      focusedSessionId, isTerminalTargetCurrent, terminalWriter: createTerminalWriter(write, assert.fail),
    });
    actions.runInContext(state);
    writer.enqueue("discard");
    vm.runInContext(action, state);
    assert.equal(state.liveBroadcast, null);
    assert.equal(state.liveBroadcastGeneration, 2);
    assert.match(state.liveBroadcastError, reason);
    assert.equal(writer.pendingBytes(), 0);
    assert.equal(focusedSessionId(currentTabs, activeId), focusedId);
    state.routeTerminalInput({ sessionId: focusedId, processInstanceId: focusedId + 100, input: "after", mirrorToBroadcast: true });
    await setImmediate();
    assert.deepEqual(writes, [[focusedId + 100, "after"]]);
  });
}

for (const [encoding, interrupt] of [["legacy", "\x03"], ["Kitty", "\x1b[99;5u"]]) {
  test(`paced paste drops keystrokes and sends ${encoding} Ctrl+C after cleanup`, async () => {
    const controller = new AbortController();
    const { promise: finished, resolve } = Promise.withResolvers<void>();
    const activePastes = new Map([[101, { controller, deferredBytes: 0, finished }]]);
    const writes: string[] = [];
    const context = vm.createContext({
      sessions, activePastes, liveBroadcast: null, liveBroadcastWriter: null, liveBroadcastGeneration: 0,
      isTerminalTargetCurrent, utf8ByteLength, maximumLiveBroadcastQueuedBytes, console,
      terminalWriter: createTerminalWriter(async (_id, input) => { writes.push(input); }, assert.fail),
    });
    actions.runInContext(context);
    const route = (input: string, mirrorToBroadcast: boolean) =>
      context.routeTerminalInput({ sessionId: 1, processInstanceId: 101, input, mirrorToBroadcast });

    route("unexpected key", true);
    route("\x1b[1;1R", false);
    assert.equal(controller.signal.aborted, false);
    route(interrupt, true);
    assert.equal(controller.signal.aborted, true);
    assert.deepEqual(writes, ["\x1b[1;1R"]);

    activePastes.delete(101);
    resolve();
    await setImmediate();
    assert.deepEqual(writes, ["\x1b[1;1R", interrupt]);
  });
}

test("tile selection and tab reordering preserve the broadcast context", () => {
  const selected = selectSession(tabs, 2)!;
  assert.equal(focusedSessionId(selected.tabs, selected.activeId), 2);
  assert.equal(focusedSessionId(tabs, 10), 1);
  assert.equal(liveBroadcastLayoutInvalidationReason(10, tabs, selected.tabs), null);
  assert.equal(liveBroadcastLayoutInvalidationReason(10, tabs, [...tabs].reverse()), null);
  assert.equal(liveBroadcastSnapshotInvalidationReason(snapshot, sessions, focusedSessionId(selected.tabs, selected.activeId)), null);
});
