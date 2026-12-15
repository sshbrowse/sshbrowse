import assert from "node:assert/strict";
import test from "node:test";

import {
  buildFolderTree,
  connectionsInFolder,
  visibleConnectionIds,
  visibleTreeRows,
  type FolderTreeConnection,
} from "../src/lib/folderTree.ts";

interface TestConnection extends FolderTreeConnection {
  name: string;
}

test("buildFolderTree supplies missing ancestors without duplicating persisted folders", () => {
  const tree = buildFolderTree(["Customers/Acme"], [
    { id: "deep", folder: "Customers/Acme/Production", name: "Deep" },
  ]);

  assert.equal(tree.folders[0].path, "Customers");
  assert.equal(tree.folders[0].children[0].path, "Customers/Acme");
  assert.equal(tree.folders[0].children[0].children[0].path, "Customers/Acme/Production");
});

test("visibleConnectionIds follows the recursive visible order", () => {
  const tree = buildFolderTree(
    ["Team", "Team/Production", "Archive"],
    [
      { id: "archive", folder: "Archive", name: "Archive" },
      { id: "prod", folder: "Team/Production", name: "Production" },
      { id: "root", folder: "", name: "Root" },
      { id: "team", folder: "Team", name: "Team" },
    ],
  );

  assert.deepEqual(visibleConnectionIds(tree, {}), ["root", "team", "prod", "archive"]);
  assert.deepEqual(visibleConnectionIds(tree, { Team: true }), ["root", "archive"]);
  assert.deepEqual(visibleConnectionIds(tree, { "Team/Production": true }), ["root", "team", "archive"]);
  assert.deepEqual(visibleTreeRows(tree, { "Team/Production": true }), [
    { kind: "connection", id: "root", parent: "" },
    { kind: "folder", id: "Team", parent: "" },
    { kind: "connection", id: "team", parent: "Team" },
    { kind: "folder", id: "Team/Production", parent: "Team" },
    { kind: "folder", id: "Archive", parent: "" },
    { kind: "connection", id: "archive", parent: "Archive" },
  ]);
});

test("connectionsInFolder includes direct and nested descendants", () => {
  const connections: TestConnection[] = [
    { id: "root", folder: "", name: "Root" },
    { id: "team", folder: "Team", name: "Team" },
    { id: "prod", folder: "Team/Production", name: "Production" },
    { id: "teamwork", folder: "Teamwork", name: "Teamwork" },
    { id: "other", folder: "Other", name: "Other" },
  ];

  assert.deepEqual(connectionsInFolder(connections, "Team").map((connection) => connection.id), ["team", "prod"]);
  assert.deepEqual(connectionsInFolder(connections, "Team/Production").map((connection) => connection.id), ["prod"]);
  assert.deepEqual(connectionsInFolder(connections, "Archive"), []);
});
