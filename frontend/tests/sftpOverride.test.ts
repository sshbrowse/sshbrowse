import assert from "node:assert/strict";
import test from "node:test";
import { loadSFTPOverride, preferenceKeys } from "../src/lib/storage.ts";
import { storage } from "./storage.ts";

const { sftpExecutable, sftpOverrideEnabled } = preferenceKeys;

test("SFTP defaults to the system client", () => {
  assert.deepEqual(loadSFTPOverride(storage()), { executable: "", enabled: false });
});

test("saved paths stay active unless switched off", () => {
  const executable = "/custom brew/opt/openssh/bin/sftp";
  const local = storage({ [sftpExecutable]: executable });
  assert.deepEqual(loadSFTPOverride(local), { executable, enabled: true });

  local.setItem(sftpOverrideEnabled, "false");
  assert.deepEqual(loadSFTPOverride(local), { executable, enabled: false });
});

test("the switch can be on without a saved path", () => {
  const local = storage({ [sftpOverrideEnabled]: "true" });
  assert.deepEqual(loadSFTPOverride(local), { executable: "", enabled: true });
});
