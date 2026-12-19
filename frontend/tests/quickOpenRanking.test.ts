import assert from "node:assert/strict";
import test from "node:test";
import { connection } from "./connections.ts";
import { quickOpenRank, quickOpenResults } from "../src/lib/quickOpenRanking.ts";

const worker = connection({
  id: "connection",
  folder: "Production",
  name: "Web worker",
  host: "web.internal",
  provenance: { sshConfigAlias: "web-prod" },
});

test("Quick Open defaults to the typed destination unless exactly one saved match is exact", () => {
  const db = connection({ name: "Stockholm", host: "sto-db-01" });
  for (const text of ["sto-db-1", "sto-db", "db-01"]) {
    const { rows, selected } = quickOpenResults([db], text);
    assert.deepEqual(rows[selected], { kind: "connect", text });
    assert.equal(rows[1].kind, "saved");
  }
  assert.equal(quickOpenResults([db], " STO-DB-01 ").selected, 1);
  assert.equal(quickOpenResults([db, { ...db, user: "ops" }], db.host).selected, 0);
  assert.equal(quickOpenResults([db], "").selected, 0);
});

test("Quick Open keeps an old import alias searchable without selecting the edited host", () => {
  const imported = { ...worker, name: "web-prod", host: "web-prod" };
  assert.equal(quickOpenResults([imported], "WEB-PROD").selected, 1);
  for (const edited of [{ ...imported, host: worker.host }, worker]) {
    const { rows, selected } = quickOpenResults([edited], "WEB-PROD");
    assert.deepEqual(rows[selected], { kind: "connect", text: "WEB-PROD" });
    assert.deepEqual(rows[1], { kind: "saved", connection: edited });
  }
});

test("Quick Open ranks exact names and hosts before prefixes, substrings, and fuzzy matches", () => {
  assert.equal(quickOpenRank(worker, "WEB WORKER"), 0);
  assert.equal(quickOpenRank(worker, "WEB.INTERNAL"), 0);
  assert.equal(quickOpenRank(worker, "web"), 1);
  assert.equal(quickOpenRank(worker, "nal"), 2);
  assert.equal(quickOpenRank(worker, "wkw"), 3);
  assert.equal(quickOpenRank(worker, "missing"), -1);
});
