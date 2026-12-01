import assert from "node:assert/strict";
import test from "node:test";
import { sendPacedPaste } from "../src/lib/terminalPaste.ts";

test("send lines submits each line with Enter at the configured interval", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const writes: string[] = [];
  const sending = sendPacedPaste("first\r\n\nlast 🧪", 100, new AbortController().signal,
    async (line) => {
      writes.push(line);
      return true;
    },
    () => {},
  );
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(writes, ["first\r"]);
  t.mock.timers.tick(99);
  assert.deepEqual(writes, ["first\r"]);
  t.mock.timers.tick(1);
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(writes, ["first\r", "\r"]);
  t.mock.timers.tick(100);
  await sending;
  assert.deepEqual(writes, ["first\r", "\r", "last 🧪\r"]);
});

test("cancelling during a delay stops before the next line", async () => {
  const controller = new AbortController();
  const writes: string[] = [];
  await sendPacedPaste("one\ntwo\n", 10_000, controller.signal,
    async (line) => {
      writes.push(line);
      return true;
    },
    ({ sent }) => {
      if (sent === 1) setTimeout(() => controller.abort(), 0);
    },
  );
  assert.deepEqual(writes, ["one\r"]);
});
