import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { terminalPaneActions } from "./appScript.ts";
import { splitTerminalInput, type TerminalInputEvent } from "../src/lib/terminalInput.ts";

const actions = terminalPaneActions("connect", "setStatus", "routeTerminalData", "positionSearch");

test("startup keeps a command intact and never replays input from a failed attempt", async () => {
  const writes: TerminalInputEvent[] = [];
  let open = Promise.withResolvers<void>();
  const pane = vm.createContext({
    sessionId: 1, nextProcessInstanceId: 10, loggingRevision: 0, connection: null,
    selected: true, searchOpen: false, disposed: false, programName: "shell",
    startupInput: "", startupInputBlocked: false, maximumStartupInput: 1024, splitTerminalInput,
    terminal: { focus() {}, write() {} }, Sessions: { OpenLocal: () => open.promise },
    onprocesschange() {}, onstatus() {}, requestResize() {},
    oninput: (event: TerminalInputEvent) => writes.push(event),
  });
  actions.runInContext(pane);
  const first = pane.connect(true);
  pane.routeTerminalData("discard");
  open.reject(new Error("failed"));
  await first;

  open = Promise.withResolvers<void>();
  const second = pane.connect(true);
  pane.routeTerminalData("echo ");
  assert.equal(writes.length, 0);
  open.resolve();
  await second;
  pane.routeTerminalData("pwd\r");
  assert.deepEqual(writes.map(e => [e.processInstanceId, e.input, e.mirrorToBroadcast]), [
    [11, "echo ", false], [11, "pwd\r", true],
  ]);
});

test("Find and the paste banner leave every row visible in a small tile", () => {
  const pane = vm.createContext({
    disposed: false, searchResult: { resultCount: 1 }, searchAtBottom: false, bannersAtTop: false,
    terminal: { rows: 6, cols: 8, buffer: { active: { viewportY: 10 } } },
    getComputedStyle: () => ({ marginBottom: "2px" }),
    container: {
      getBoundingClientRect: () => ({ top: 0, bottom: 117, height: 117 }),
      querySelector: () => ({ getBoundingClientRect: () => ({ top: 8, left: 8, width: 72, height: 96 }) }),
    },
  });
  actions.runInContext(pane);
  const area = () => ({ top: pane.bannersAtTop ? 25 : 0, bottom: pane.bannersAtTop ? 117 : 92, height: 92 });
  const bar = () => {
    const top = pane.searchAtBottom ? area().bottom - 50 : area().top + 2;
    return { top, bottom: top + 48, height: 48, left: 2 };
  };
  pane.searchArea = { getBoundingClientRect: area };
  pane.searchInput = { form: { getBoundingClientRect: bar } };
  for (let row = 0; row < 6; row++) {
    const y = row + 10;
    pane.terminal.getSelectionPosition = () => ({ start: { x: 0, y }, end: { x: 5, y } });
    pane.positionSearch();
    const top = 8 + row * 16;
    assert.ok(top >= area().top && top + 16 <= area().bottom, `banner covers row ${row}`);
    assert.ok(top >= bar().bottom || top + 16 <= bar().top, `Find covers row ${row}`);
  }
});
