import assert from "node:assert/strict";
import test from "node:test";
import type { Connection } from "../bindings/sshbrowse/internal/profile/models.ts";
import { quickOpenRank } from "../src/lib/quickOpenRanking.ts";

const connection: Connection = {
  id: "connection",
  folder: "Production",
  name: "Web worker",
  host: "web.internal",
  user: "",
  port: 0,
  identityFile: "",
  jumpHost: "",
  agentForwarding: false,
  x11Forwarding: false,
  logOutput: false,
  localForwards: [],
  remoteForwards: [],
  dynamicForwards: [],
  provenance: { sshConfigAlias: "web-prod" },
};

test("Quick Open ranks exact names and SSH aliases before prefixes, substrings, and fuzzy matches", () => {
  assert.equal(quickOpenRank(connection, "WEB WORKER"), 0);
  assert.equal(quickOpenRank(connection, "WEB.INTERNAL"), 0);
  assert.equal(quickOpenRank(connection, "WEB-PROD"), 0);
  assert.equal(quickOpenRank(connection, "web"), 1);
  assert.equal(quickOpenRank(connection, "nal"), 2);
  assert.equal(quickOpenRank(connection, "wkw"), 3);
  assert.equal(quickOpenRank(connection, "missing"), -1);
});
