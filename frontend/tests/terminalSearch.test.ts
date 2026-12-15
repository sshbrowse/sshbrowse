import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { type TestContext } from "node:test";
import type { IBufferRange, ITerminalOptions, Terminal as TerminalType } from "@xterm/xterm";
import type { ISearchResultChangeEvent } from "@xterm/addon-search";
import { keyboardEvent } from "./keyboard.ts";

import {
  SearchSelectionCopyGuard,
  terminalSearchCommandFor,
  terminalSearchRefreshDelay,
  terminalSearchBufferIsSafe,
  terminalSearchView,
  TerminalSearchSession,
} from "../src/lib/terminalSearch.ts";

const { Terminal } = createRequire(import.meta.url)("@xterm/xterm") as { Terminal: typeof TerminalType };

function searchTerminal(context: TestContext, options: ITerminalOptions = {}) {
  const terminal = new Terminal({ cols: 80, rows: 5, scrollback: 50000, allowProposedApi: true, ...options });
  const guard = new SearchSelectionCopyGuard();
  let selection: IBufferRange | undefined;
  // The real buffer and addon run without opening a DOM renderer. Stub only
  // public selection methods, mirroring xterm's browser selection service.
  terminal.select = (x, y, length) => {
    if (!guard.preservingSelection) {
      guard.run(() => {
        selection = {
          start: { x, y },
          end: { x: (x + length) % terminal.cols, y: y + Math.floor((x + length) / terminal.cols) },
        };
      });
    }
  };
  terminal.getSelectionPosition = () => selection;
  terminal.hasSelection = () => selection !== undefined;
  terminal.clearSelection = () => {
    if (!guard.preservingSelection) {
      selection = undefined;
    }
  };
  terminal.getSelection = () => {
    if (!selection) return "";
    let text = "";
    for (let row = selection.start.y; row <= selection.end.y; row++) {
      const start = row === selection.start.y ? selection.start.x : 0;
      const end = row === selection.end.y ? selection.end.x : terminal.cols;
      const line = terminal.buffer.active.getLine(row);
      if (row > selection.start.y && !line?.isWrapped) text += "\n";
      text += line?.translateToString(false, start, end) ?? "";
    }
    return text;
  };
  const results: ISearchResultChangeEvent[] = [];
  const errors: string[] = [];
  let queryFocused = true;
  const session = new TerminalSearchSession(terminal, guard, {
    onResults: (result) => results.push(result),
    onError: (message) => errors.push(message),
    isQueryFocused: () => queryFocused,
  });
  context.after(() => {
    session.dispose();
    terminal.dispose();
  });
  return {
    terminal,
    session,
    results,
    errors,
    blurQuery() { queryFocused = false; },
    focusQuery() { queryFocused = true; session.refresh(); },
    write(text: string) { return new Promise<void>((resolve) => terminal.write(text, resolve)); },
  };
}

function waitForRefresh() {
  // These integration cases keep xterm's asynchronous writes and addon cache
  // timers on the same real clock. Scheduler-only cases below use mock timers.
  return new Promise((resolve) => setTimeout(resolve, terminalSearchRefreshDelay + 50));
}

test("literal search preserves buffer columns after Unicode lowercase expansion", async (context) => {
  const search = searchTerminal(context);
  await search.write("İfoo.bar İFOO.BAR fooXbar");
  assert.equal(search.session.find("foo.bar", false, "next", true), true);
  assert.equal(search.results.at(-1)?.resultCount, 2);
  assert.deepEqual(search.terminal.getSelectionPosition(), { start: { x: 1, y: 0 }, end: { x: 8, y: 0 } });
  assert.equal(search.terminal.getSelection(), "foo.bar");
  assert.equal(search.session.find("foo.bar", false, "next"), true);
  assert.deepEqual(search.terminal.getSelectionPosition(), { start: { x: 10, y: 0 }, end: { x: 17, y: 0 } });
  assert.equal(search.terminal.getSelection(), "FOO.BAR");
  assert.equal(search.session.find("foo.bar", false, "previous"), true);
  assert.equal(search.terminal.getSelection(), "foo.bar");
  assert.equal(search.session.find("foo.bar", true, "next", true), true);
  assert.equal(search.results.at(-1)?.resultCount, 1);
  assert.equal(search.terminal.getSelection(), "foo.bar");
});

test("find input uses Enter and Shift+Enter to navigate and Escape to close", () => {
  assert.equal(terminalSearchCommandFor(keyboardEvent()), "next");
  assert.equal(terminalSearchCommandFor(keyboardEvent({ shiftKey: true })), "previous");
  assert.equal(terminalSearchCommandFor(keyboardEvent({ key: "Escape" })), "close");
  assert.equal(terminalSearchCommandFor(keyboardEvent({ key: "f" })), null);
});

test("find input leaves clipboard modifiers and IME confirmation alone", () => {
  for (const modifier of ["ctrlKey", "altKey", "metaKey", "isComposing"] as const) {
    assert.equal(terminalSearchCommandFor(keyboardEvent({ [modifier]: true })), null, modifier);
  }
  assert.equal(terminalSearchCommandFor(keyboardEvent({ keyCode: 229 })), null);
  for (const key of ["c", "v", "x", "a"]) {
    assert.equal(terminalSearchCommandFor(keyboardEvent({ key, metaKey: true })), null);
    assert.equal(terminalSearchCommandFor(keyboardEvent({ key, ctrlKey: true })), null);
  }
});

test("selection suppression ends even if selecting fails", () => {
  const guard = new SearchSelectionCopyGuard();
  assert.throws(() => guard.run(() => {
    assert.equal(guard.active, true);
    guard.run(() => assert.equal(guard.active, true));
    assert.equal(guard.active, true);
    throw new Error("selection failed");
  }), /selection failed/);
  assert.equal(guard.active, false);
});

test("actual addon refresh sees an overwritten line even when the cursor ends in the same place", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo");
  assert.equal(search.session.find("foo", false, "next", true), true);
  assert.equal(search.results.at(-1)?.resultCount, 1);
  await search.write("\rbar");
  await waitForRefresh();
  assert.equal(search.results.at(-1)?.resultCount, 0);
  assert.equal(search.terminal.hasSelection(), false);
  assert.equal(search.session.find("foo", false, "next"), false);
});

test("unfocused search pauses refreshes and catches up on focus without moving the viewport", async (context) => {
  const search = searchTerminal(context, { rows: 3 });
  await search.write("needle\r\nmanual\r\n" + "other\r\n".repeat(10));
  assert.equal(search.session.find("needle", false, "next", true), true);
  search.blurQuery();
  search.terminal.select(0, 1, 6);
  const selection = search.terminal.getSelectionPosition();
  await search.write("needle\r\n");
  // Refresh must preserve a viewport changed after the background output.
  search.terminal.scrollToLine(3);
  search.session.refresh();
  assert.equal(search.terminal.buffer.active.viewportY, 3);
  assert.deepEqual(search.terminal.getSelectionPosition(), selection);
  assert.equal(search.terminal.getSelection(), "manual");
  assert.equal(search.results.at(-1)?.resultCount, 1, "background output does not rescan history");
  search.focusQuery();
  assert.equal(search.terminal.buffer.active.viewportY, 3);
  assert.equal(search.results.at(-1)?.resultCount, 2);
});

test("refocusing unchanged results skips a rescan and leaves Next usable", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo foo");
  search.session.find("foo", false, "next", true);
  const updates = search.results.length;
  search.blurQuery();
  search.focusQuery();
  assert.equal(search.results.length, updates);
  search.session.find("foo", false, "next");
  assert.equal(search.terminal.getSelectionPosition()?.start.x, 4);
});

test("refocusing dirty results refreshes the count without advancing an unchanged match", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo foo");
  search.session.find("foo", false, "next", true);
  search.session.find("foo", false, "next");
  const selection = search.terminal.getSelectionPosition();
  search.blurQuery();
  await search.write(" foo");
  search.focusQuery();
  assert.deepEqual(search.terminal.getSelectionPosition(), selection);
  assert.equal(search.results.at(-1)?.resultCount, 3);
});

test("Next and Previous advance from an unchanged match after dirty cache rebuild", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo foo foo");
  search.session.find("foo", false, "next", true);
  assert.equal(search.terminal.getSelectionPosition()?.start.x, 0);
  await search.write("\rfoo foo foo");
  search.session.find("foo", false, "next");
  assert.equal(search.terminal.getSelectionPosition()?.start.x, 4);
  await search.write("\rfoo foo foo");
  search.session.find("foo", false, "previous");
  assert.equal(search.terminal.getSelectionPosition()?.start.x, 0);
  const resultCount = search.results.length;
  await waitForRefresh();
  assert.equal(search.results.length, resultCount, "explicit navigation cancels the pending refresh");
});

test("Next does not skip a replacement when the previously selected match was overwritten", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo foo foo");
  search.session.find("foo", false, "next", true);
  await search.write("\rbar foo foo");
  search.session.find("foo", false, "next");
  assert.equal(search.terminal.getSelectionPosition()?.start.x, 4);
});

test("Previous searches before the original anchor when its match was overwritten", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo xxx foo foo");
  search.session.find("foo", false, "next", true);
  search.session.find("foo", false, "next");
  assert.equal(search.terminal.getSelectionPosition()?.start.x, 8);
  await search.write("\rfoo xxx zzz foo");
  search.session.find("foo", false, "previous");
  assert.equal(search.terminal.getSelectionPosition()?.start.x, 0);
});

test("disposing search cancels delayed refresh without changing ordinary selection", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo manual");
  search.session.find("foo", false, "next", true);
  await search.write("\rfoo manual");
  search.session.dispose();
  search.terminal.select(4, 0, 6);
  const resultsBeforeClose = search.results.length;
  await waitForRefresh();
  assert.equal(search.results.length, resultsBeforeClose);
  assert.equal(search.terminal.getSelection(), "manual");
});

test("scrollback trimming invalidates matches through public APIs", async (context) => {
  const search = searchTerminal(context, { rows: 3 });
  await search.write("needle\r\n" + "other\r\n".repeat(10));
  context.mock.timers.enable({ apis: ["setTimeout"] });
  search.session.find("needle", false, "next", true);
  assert.equal(search.results.at(-1)?.resultCount, 1);
  search.terminal.options.scrollback = 0;
  search.session.invalidate();
  context.mock.timers.tick(terminalSearchRefreshDelay);
  assert.equal(search.results.at(-1)?.resultCount, 0);
});

test("large wrapped output fails before entering the addon and recovers after history is removed", async (context) => {
  const search = searchTerminal(context, { cols: 2 });
  await search.write("a".repeat(3000));
  context.mock.timers.enable({ apis: ["setTimeout"] });
  assert.equal(terminalSearchBufferIsSafe(search.terminal), false);
  assert.equal(search.session.find("z", false, "next", true), false);
  assert.equal(search.errors.at(-1), "Search unavailable: wrapped output is too large.");
  assert.equal(search.results.at(-1)?.resultCount, 0);
  search.terminal.options.scrollback = 0;
  search.session.invalidate();
  context.mock.timers.tick(terminalSearchRefreshDelay);
  assert.equal(terminalSearchBufferIsSafe(search.terminal), true);
  assert.equal(search.errors.at(-1), "");
  assert.equal(search.results.at(-1)?.resultCount, 0);
});

test("wrapped work budget allows fifty thousand flat rows even in a wide terminal", async (context) => {
  const search = searchTerminal(context, { cols: 300, rows: 2 });
  await search.write("x\r\n".repeat(50000));
  assert.ok(search.terminal.buffer.active.length >= 50000);
  assert.equal(terminalSearchBufferIsSafe(search.terminal), true);
  assert.equal(search.session.find("missing", false, "next", true), false);
  assert.equal(search.errors.at(-1), "");
});

test("wrapped-line guard accepts its row boundary and rejects a longer run", async (context) => {
  const search = searchTerminal(context, { cols: 2 });
  await search.write("a".repeat(2 * 256));
  assert.equal(terminalSearchBufferIsSafe(search.terminal), true);
  await search.write("aa");
  assert.equal(terminalSearchBufferIsSafe(search.terminal), false);
});

test("wrapped work budget also bounds several individually permitted runs", async (context) => {
  const search = searchTerminal(context);
  await search.write(("a".repeat(80 * 255) + "\r\n").repeat(4));
  assert.equal(terminalSearchBufferIsSafe(search.terminal), false);
  assert.equal(search.session.find("missing", false, "next", true), false);
  assert.equal(search.errors.at(-1), "Search unavailable: wrapped output is too large.");
});

test("continuous output limits focused refreshes to one scan per second", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo");
  context.mock.timers.enable({ apis: ["setTimeout"] });
  search.session.find("foo", false, "next", true);
  const initialResults = search.results.length;
  for (let elapsed = 0; elapsed < 3000; elapsed += 20) {
    search.session.invalidate();
    context.mock.timers.tick(20);
    assert.equal(search.results.length - initialResults, Math.floor((elapsed + 20) / 1000), `at ${elapsed + 20} ms`);
  }
  context.mock.timers.tick(terminalSearchRefreshDelay);
  assert.equal(search.results.length, initialResults + 3, "no extra refresh after output stops");
});

test("a pending refresh does no work after search loses focus", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo");
  context.mock.timers.enable({ apis: ["setTimeout"] });
  search.session.find("foo", false, "next", true);
  const initialResults = search.results.length;
  search.session.invalidate();
  search.blurQuery();
  context.mock.timers.tick(terminalSearchRefreshDelay);
  for (let update = 0; update < 5; update++) {
    search.session.invalidate();
    context.mock.timers.tick(terminalSearchRefreshDelay);
  }
  assert.equal(search.results.length, initialResults);
  search.focusQuery();
  assert.equal(search.results.length, initialResults + 1);
  context.mock.timers.tick(terminalSearchRefreshDelay);
  assert.equal(search.results.length, initialResults + 1);
});

test("unexpected addon failure reports a bounded error and pauses automatic retries", async (context) => {
  const search = searchTerminal(context);
  await search.write("foo");
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const loadAddon = search.terminal.loadAddon;
  search.terminal.loadAddon = () => { throw new Error("fixture failure"); };
  assert.equal(search.session.find("foo", false, "next", true), false);
  assert.equal(search.errors.at(-1), "Could not search terminal output.");
  assert.equal(search.results.at(-1)?.resultCount, 0);
  const initialResults = search.results.length;
  search.terminal.loadAddon = loadAddon;
  const written = search.write("\rfoo");
  context.mock.timers.tick(0);
  await written;
  context.mock.timers.tick(terminalSearchRefreshDelay);
  assert.equal(search.results.length, initialResults);
  assert.equal(search.session.find("foo", false, "next", true), true);
  assert.equal(search.errors.at(-1), "");
});

test("search finds retained wrapped output with zero scrollback without changing the real first row", async (context) => {
  const search = searchTerminal(context, { cols: 80, rows: 24, scrollback: 0 });
  await search.write("a".repeat(80 * 30) + "foo");
  assert.equal(search.terminal.buffer.active.getLine(0)?.isWrapped, true);
  assert.equal(search.session.find("foo", false, "next", true), true);
  assert.equal(search.results.at(-1)?.resultCount, 1);
  assert.equal(search.terminal.getSelection(), "foo");
  assert.equal(search.terminal.buffer.active.getLine(0)?.isWrapped, true);
});

test("search follows a trimmed wrapped head across retained rows, including wide cells", async (context) => {
  const search = searchTerminal(context, { cols: 8, rows: 3, scrollback: 0 });
  await search.write("a".repeat(8 * 6) + "abc中文def" + "b".repeat(7));
  assert.equal(search.terminal.buffer.active.getLine(0)?.isWrapped, true);
  assert.equal(search.session.find("abc中文def", false, "next", true), true);
  assert.equal(search.terminal.getSelection(), "abc中文def");
  assert.deepEqual(search.terminal.getSelectionPosition(), { start: { x: 0, y: 0 }, end: { x: 2, y: 1 } });
  assert.equal(search.session.find("中文", false, "next", true), true);
  assert.deepEqual(search.terminal.getSelectionPosition(), { start: { x: 3, y: 0 }, end: { x: 7, y: 0 } });
  assert.equal(search.terminal.buffer.active.getLine(0)?.isWrapped, true);
});

test("search buffer view respects retained bounds and follows normal and alternate buffers", async (context) => {
  const search = searchTerminal(context, { cols: 8, rows: 3, scrollback: 0 });
  await search.write("a".repeat(8 * 6) + "abc中文def" + "b".repeat(7));
  const view = terminalSearchView(search.terminal);
  const normal = view.buffer.active;
  assert.equal(normal.getLine(-1), undefined);
  assert.equal(normal.getLine(normal.length), undefined);
  assert.equal(normal.getLine(normal.length + 1), undefined);
  assert.equal(normal.getLine(0)?.isWrapped, false);
  assert.equal(search.terminal.buffer.active.getLine(0)?.isWrapped, true);
  await search.write("\r\nordinary");
  assert.equal(search.session.find("ordinary", false, "next", true), true);
  await search.write("\x1b[?1049hALT中文");
  assert.equal(view.buffer.active.type, "alternate");
  assert.notEqual(view.buffer.active, normal);
  assert.equal(search.session.find("ALT中文", false, "next", true), true);
  await search.write("\x1b[?1049l");
  assert.equal(view.buffer.active.type, "normal");
  assert.equal(view.buffer.active, normal);
  assert.equal(search.session.find("ordinary", false, "next", true), true);
});
