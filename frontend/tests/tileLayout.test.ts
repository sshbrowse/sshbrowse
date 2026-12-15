import assert from "node:assert/strict";
import test from "node:test";

import { tileGrid } from "../src/lib/tileLayout.ts";

for (const [count, columns, rowSizes] of [
  [3, 3, [3]],
  [5, 6, [3, 2]],
  [8, 6, [3, 3, 2]],
  [10, 12, [4, 3, 3]],
] as const) {
  test(`${count} panes fill each row from left to right without gaps or overlaps`, () => {
    const layout = tileGrid(count);
    assert.equal(layout.columns, columns);
    assert.equal(layout.rows, rowSizes.length);
    assert.equal(layout.placements.length, count);
    let index = 0;
    for (const [row, size] of rowSizes.entries()) {
      const columnSpan = columns / size;
      for (let column = 1; column <= columns; column += columnSpan) {
        assert.deepEqual(layout.placements[index++], { row: row + 1, column, columnSpan });
      }
    }
  });
}
