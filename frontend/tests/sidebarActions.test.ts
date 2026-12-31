import assert from "node:assert/strict";
import test from "node:test";

import {
  actionConnections,
  connectionAddress,
  connectionsToMove,
  openConnectionsInNewTab,
  selectedConnections,
  validDropFolder,
} from "../src/lib/sidebarActions.ts";
import { placeNewSession, type SessionPlacement } from "../src/lib/routing.ts";
import { maximumTabs, sessionIds, type Tab } from "../src/lib/tabs.ts";

function connection(id: string, folder = "") {
  return { id, name: id, user: id, host: `${id}.example`, port: 22, folder };
}

const connections = [connection("a"), connection("b", "prod"), connection("c", "prod/db")];

test("Connect in New Tab preserves existing tabs and follows tiling and capacity limits", () => {
  const cases = [
    { tiling: false, selected: 1, existing: 1, sizes: [1], attempts: 1 },
    { tiling: true, selected: 1, existing: 1, sizes: [1], attempts: 1 },
    { tiling: false, selected: 3, existing: 1, sizes: [1, 1, 1], attempts: 3 },
    { tiling: false, tileRemaining: true, selected: 15, existing: 1, sizes: [12, 3], attempts: 15 },
    { tiling: true, selected: 2, existing: 1, sizes: [2], attempts: 2 },
    { tiling: true, selected: 15, existing: 1, sizes: [12, 3], attempts: 15 },
    { tiling: true, selected: 15, existing: 19, sizes: [12], attempts: 13 },
    { tiling: false, selected: 3, existing: 19, sizes: [1], attempts: 2 },
    { tiling: true, selected: 3, existing: 20, sizes: [], attempts: 1 },
  ];
  const firstNewId = 50;
  for (const scenario of cases) {
    const workspace: Tab = { id: 1, kind: "workspace", sessionIds: [1, 2], selectedSessionId: 2 };
    const originalTabs: Tab[] = [workspace, ...Array.from({ length: scenario.existing - 1 }, (_, index): Tab => ({
      id: index + 2, kind: "session", sessionId: index + 3,
    }))];
    const originalSnapshot = structuredClone(originalTabs);
    let placement: SessionPlacement = { tabs: originalTabs, activeId: 1, nextTabId: firstNewId };
    let attempts = 0;
    const selected = Array.from({ length: scenario.selected }, (_, index) => connection(String(index)));
    openConnectionsInNewTab(selected, (target, _autofocus, useTiling = scenario.tiling) => {
      attempts++;
      const next = placeNewSession(placement.tabs, placement.activeId, 100 + Number(target.id), useTiling, placement.nextTabId);
      if (next.tabs.length > maximumTabs) return false;
      placement = next;
      return true;
    }, scenario.tileRemaining);
    const newTabs = placement.tabs.slice(scenario.existing);
    const openedIds = newTabs.flatMap(sessionIds);
    assert.deepEqual(newTabs.map((tab) => sessionIds(tab).length), scenario.sizes, JSON.stringify(scenario));
    assert.deepEqual(openedIds, Array.from({ length: openedIds.length }, (_, index) => 100 + index));
    assert.equal(attempts, scenario.attempts);
    assert.deepEqual(originalTabs, originalSnapshot);
    assert.deepEqual(placement.tabs.slice(0, scenario.existing), originalSnapshot);
    assert.equal(placement.tabs[0], workspace);
    assert.equal(placement.nextTabId, firstNewId + newTabs.length);
    assert.equal(placement.activeId, newTabs.at(-1)?.id ?? workspace.id);
    for (const [index, tab] of newTabs.entries()) {
      assert.equal(tab.id, firstNewId + index);
      assert.equal(tab.kind, sessionIds(tab).length === 1 ? "session" : "workspace");
      if (tab.kind === "workspace") assert.equal(tab.selectedSessionId, tab.sessionIds.at(-1));
    }
  }
});

test("sidebar action targets preserve source order and selection semantics", () => {
  assert.deepEqual(selectedConnections(connections, new Set(["c", "a"])), [connections[0], connections[2]]);
  assert.deepEqual(actionConnections(connections, ["c", "a"], "c"), [connections[0], connections[2]]);
  assert.deepEqual(actionConnections(connections, ["c", "a"], "b"), [connections[1]]);
});

test("display addresses include the username and port when set", () => {
  assert.equal(connectionAddress(connection("a")), "a@a.example:22");
  assert.equal(connectionAddress({ ...connection("a"), user: "", port: 0 }), "a.example");
});

test("folder drops reject invalid destinations and connection moves skip no-ops", () => {
  const folder = { kind: "folder" as const, path: "prod" };
  assert.equal(validDropFolder(folder, "prod"), null);
  assert.equal(validDropFolder(folder, "prod/db"), null);
  assert.equal(validDropFolder(folder, ""), null);
  assert.equal(validDropFolder(folder, "archive"), "archive");
  assert.deepEqual(connectionsToMove(connections, ["b", "c"], "prod"), [connections[2]]);
});
