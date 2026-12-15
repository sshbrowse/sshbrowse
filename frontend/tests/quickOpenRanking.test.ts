import assert from "node:assert/strict";
import test from "node:test";
import { connection } from "./connections.ts";
import { quickOpenRank } from "../src/lib/quickOpenRanking.ts";

const worker = connection({
  id: "connection",
  folder: "Production",
  name: "Web worker",
  host: "web.internal",
  provenance: { sshConfigAlias: "web-prod" },
});

test("Quick Open ranks exact names and SSH aliases before prefixes, substrings, and fuzzy matches", () => {
  assert.equal(quickOpenRank(worker, "WEB WORKER"), 0);
  assert.equal(quickOpenRank(worker, "WEB.INTERNAL"), 0);
  assert.equal(quickOpenRank(worker, "WEB-PROD"), 0);
  assert.equal(quickOpenRank(worker, "web"), 1);
  assert.equal(quickOpenRank(worker, "nal"), 2);
  assert.equal(quickOpenRank(worker, "wkw"), 3);
  assert.equal(quickOpenRank(worker, "missing"), -1);
});
