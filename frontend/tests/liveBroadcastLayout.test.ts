import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createLiveBroadcastWriter, liveBroadcastLayoutInvalidationReason, liveBroadcastSnapshotInvalidationReason, maximumLiveBroadcastQueuedBytes } from "../src/lib/liveBroadcast.ts";
import { detachSession, focusedSessionId, selectSession, tileTab } from "../src/lib/workspace.ts";
import { isTerminalTargetCurrent, utf8ByteLength } from "../src/lib/terminalInput.ts";
import type { Tab } from "../src/lib/tabs.ts";

const tabs: Tab[] = [
  { id: 10, kind: "workspace", sessionIds: [1, 2], selectedSessionId: 1 },
  { id: 20, kind: "session", sessionId: 3 },
];
const snapshot = [1, 2].map((id) => ({ logicalSessionId: id, processInstanceId: id + 100, label: `session ${id}` }));
const sessions = [1, 2, 3].map((id) => ({ id, processInstanceId: id + 100, status: "live" as const }));

// Exercise the actual App actions so removing their safety guard fails the test.
const source = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
const script = source.slice(source.indexOf(">", source.indexOf("<script")) + 1, source.indexOf("</script>"));
const ast = ts.createSourceFile("App.ts", script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const names = ["activateTab", "applyTabLayout", "stopLiveBroadcast", "tileTab", "detachSession", "routeTerminalInput"];
const actions = ast.statements.filter((node) => ts.isFunctionDeclaration(node) && node.name && names.includes(node.name.text));
assert.equal(actions.length, names.length);
const appActions = ts.transpile(actions.map((node) => node.getText(ast)).join("\n"), { target: ts.ScriptTarget.ES2022 });

for (const [action, reason] of [
  ["detachSession(1)", /layout changed/],
  ["tileTab(20, 10)", /layout changed/],
  ["activateTab(20)", /switched tabs/],
] as const) {
  test(`${action} stops live input before the change, discards queued input and routes subsequent input locally`, async () => {
    const writes: Array<[number, string]> = [];
    const write = async (id: number, input: string) => { writes.push([id, input]); };
    const writer = createLiveBroadcastWriter(snapshot, write, () => {});
    const state = {
      activeId: 10, nextTabId: 30,
      sessions,
      liveBroadcast: { snapshot } as { snapshot: typeof snapshot } | null,
      liveBroadcastWriter: writer, liveBroadcastGeneration: 1, liveBroadcastError: "",
      activePastes: new Map(),
      liveBroadcastLayoutInvalidationReason, liveBroadcastSnapshotInvalidationReason,
      detachSessionState: detachSession, tileTabState: tileTab,
      focusedSessionId, isTerminalTargetCurrent, Sessions: { Write: write }, console,
    };
    let currentTabs = tabs;
    Object.defineProperty(state, "tabs", {
      get: () => currentTabs,
      set: (next: Tab[]) => {
        assert.equal(writer.isStopped(), true, "writer must stop before layout assignment");
        assert.equal(writer.pendingBytes(), 0);
        currentTabs = next;
      },
    });
    let activeId = 10;
    Object.defineProperty(state, "activeId", {
      get: () => activeId,
      set: (next: number) => {
        if (next !== activeId) assert.equal(writer.isStopped(), true, "writer must stop before tab selection");
        activeId = next;
      },
    });
    const context = vm.createContext(state);
    vm.runInContext(appActions, context);
    writer.enqueue("discard");
    vm.runInContext(action, context);
    assert.equal(state.liveBroadcast, null);
    assert.equal(state.liveBroadcastGeneration, 2);
    assert.match(state.liveBroadcastError, reason);
    assert.equal(writer.pendingBytes(), 0);
    const sessionId = focusedSessionId(currentTabs, state.activeId)!;
    context.input = { sessionId, processInstanceId: sessionId + 100, input: "after", mirrorToBroadcast: true };
    vm.runInContext("routeTerminalInput(input)", context);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(writes, [[sessionId + 100, "after"]]);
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
      Sessions: { Write: async (_id: number, input: string) => { writes.push(input); } },
    });
    vm.runInContext(appActions, context);
    const route = (input: string, mirrorToBroadcast: boolean) => {
      context.event = { sessionId: 1, processInstanceId: 101, input, mirrorToBroadcast };
      vm.runInContext("routeTerminalInput(event)", context);
    };

    route("unexpected key", true);
    route("\x1b[1;1R", false);
    assert.equal(controller.signal.aborted, false);
    route(interrupt, true);
    assert.equal(controller.signal.aborted, true);
    assert.deepEqual(writes, ["\x1b[1;1R"]);

    activePastes.delete(101);
    resolve();
    await new Promise<void>((done) => setImmediate(done));
    assert.deepEqual(writes, ["\x1b[1;1R", interrupt]);
  });
}

test("tile selection and tab reordering preserve the broadcast context", () => {
  const selected = selectSession(tabs, 2)!;
  assert.equal(liveBroadcastLayoutInvalidationReason(10, tabs, selected.tabs), null);
  assert.equal(liveBroadcastLayoutInvalidationReason(10, tabs, [...tabs].reverse()), null);
  assert.equal(liveBroadcastSnapshotInvalidationReason(snapshot, sessions, focusedSessionId(selected.tabs, selected.activeId)), null);
});
