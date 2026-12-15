import assert from "node:assert/strict";
import test from "node:test";

import {
  emptyConnectionSelection,
  focusConnection,
  focusContextConnection,
  handleSidebarBackgroundFocus,
  selectAllVisible,
  selectVisibleConnection,
} from "../src/lib/sidebarSelection.ts";

const visibleIds = ["top", "alpha", "beta", "gamma"];

test("shift selection keeps its anchor when extending in either direction", () => {
  const single = selectVisibleConnection(emptyConnectionSelection(), "alpha", visibleIds, "replace");
  assert.deepEqual(single, { selectedIds: ["alpha"], anchorId: "alpha", activeId: "alpha" });

  const dragged = selectVisibleConnection(single, "beta", visibleIds, "extend");
  assert.deepEqual(dragged, { selectedIds: ["alpha", "beta"], anchorId: "alpha", activeId: "beta" });
  assert.deepEqual(selectVisibleConnection(single, "gamma", visibleIds, "extend"), {
    selectedIds: ["alpha", "beta", "gamma"], anchorId: "alpha", activeId: "gamma",
  });
  const backwards = { selectedIds: ["top", "alpha"], anchorId: "alpha", activeId: "top" };
  assert.deepEqual(selectVisibleConnection(single, "top", visibleIds, "extend"), backwards);
  assert.deepEqual(selectVisibleConnection(dragged, "top", visibleIds, "extend"), backwards);
});

test("shift selection skips hidden rows", () => {
  const collapsedAnchor = selectVisibleConnection(emptyConnectionSelection(), "alpha", ["top", "alpha", "gamma"], "replace");
  assert.deepEqual(selectVisibleConnection(collapsedAnchor, "gamma", ["top", "alpha", "gamma"], "extend"), {
    selectedIds: ["alpha", "gamma"],
    anchorId: "alpha",
    activeId: "gamma",
  });
});

test("command selection adds and removes rows without leaving a stale active row", () => {
  const alpha = selectVisibleConnection(emptyConnectionSelection(), "alpha", visibleIds, "replace");
  const added = selectVisibleConnection(alpha, "gamma", visibleIds, "toggle");

  assert.deepEqual(added, {
    selectedIds: ["alpha", "gamma"],
    anchorId: "gamma",
    activeId: "gamma",
  });
  assert.deepEqual(selectVisibleConnection(added, "gamma", visibleIds, "toggle"), {
    selectedIds: ["alpha"],
    anchorId: "alpha",
    activeId: "alpha",
  });
  assert.deepEqual(selectVisibleConnection(alpha, "alpha", visibleIds, "toggle"), emptyConnectionSelection());
});

test("a missing shift anchor starts a new selection", () => {
  const single = selectVisibleConnection(emptyConnectionSelection(), "alpha", visibleIds, "replace");

  assert.deepEqual(selectVisibleConnection(single, "gamma", ["top", "gamma"], "extend"), {
    selectedIds: ["gamma"],
    anchorId: "gamma",
    activeId: "gamma",
  });
});

test("select all retains a visible active row and handles an empty list", () => {
  const selected = { selectedIds: ["alpha"], anchorId: "alpha", activeId: "alpha" };

  assert.deepEqual(selectAllVisible(selected, visibleIds), {
    selectedIds: visibleIds,
    anchorId: "alpha",
    activeId: "alpha",
  });
  assert.deepEqual(selectAllVisible(selected, []), emptyConnectionSelection());
});

test("returning focus to a selected row preserves the multi-selection", () => {
  const selected = {
    selectedIds: ["alpha", "beta", "gamma"],
    anchorId: "alpha",
    activeId: "gamma",
  };

  assert.deepEqual(focusConnection(selected, "beta", visibleIds), {
    ...selected,
    activeId: "beta",
  });
  assert.deepEqual(focusConnection(selected, "top", visibleIds), {
    selectedIds: ["top"],
    anchorId: "top",
    activeId: "top",
  });

  assert.deepEqual(focusContextConnection(selected, "top", visibleIds), selected);
  assert.deepEqual(focusContextConnection(selected, "beta", visibleIds), {
    ...selected,
    activeId: "beta",
  });
});

test("only direct sidebar background focus outside clicks, menus and dialogs clears selection", () => {
  const background = new EventTarget();
  const focus = { target: background, currentTarget: background, relatedTarget: null };
  handleSidebarBackgroundFocus(focus, true, false, () => assert.fail("click"));
  handleSidebarBackgroundFocus(focus, false, true, () => assert.fail("context menu"));
  handleSidebarBackgroundFocus({ ...focus, target: new EventTarget() }, false, false, () => assert.fail("row"));
  const dialogChild = Object.assign(new EventTarget(), { closest: () => ({}) });
  handleSidebarBackgroundFocus({ ...focus, relatedTarget: dialogChild }, false, false, () => assert.fail("dialog"));

  let clears = 0;
  handleSidebarBackgroundFocus(focus, false, false, () => { clears++; });
  assert.equal(clears, 1);
});
