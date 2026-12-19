import { utf8ByteLength } from "./terminalInput.ts";

const maximumPendingBytes = 64 * 1024;
const writeTimeoutMs = 10_000;

interface PendingInput {
  input: string;
  bytes: number;
  blocked: boolean;
  writing?: Promise<void>;
}

export function createTerminalWriter(
  send: (id: number, input: string) => Promise<void>,
  onError: (error: unknown) => void,
) {
  const active = new Map<number, PendingInput>();

  function reserve(id: number): PendingInput {
    const pending = { input: "", bytes: 0, blocked: false };
    active.set(id, pending);
    return pending;
  }

  function release(id: number, pending: PendingInput) {
    if (active.get(id) !== pending) return;
    active.delete(id);
    if (!pending.blocked && pending.input) enqueue(id, pending.input);
  }

  // Put the command ahead of later keystrokes, even for recipients waiting for a worker.
  function reserveAll(ids: readonly number[]) {
    const reservations = ids.map((id) => ({ id, pending: reserve(id) }));
    return () => {
      for (const { id, pending } of reservations) {
        if (!pending.writing) release(id, pending);
      }
    };
  }

  // Wails dispatches requests concurrently. Only one write may be in flight per process.
  async function write(id: number, input: string, local = false) {
    const pending = active.get(id) ?? reserve(id);
    if (pending.writing) throw new Error("Wait for pending terminal input to finish.");
    const timer = setTimeout(() => {
      if (active.get(id) !== pending) return;
      // A timeout cannot cancel an issued PTY write. Keep its slot until it settles.
      pending.blocked = true;
      onError(new Error("Terminal write timed out. Close the terminal if it stays unresponsive."));
    }, writeTimeoutMs);
    try {
      pending.writing = send(id, input);
      await pending.writing;
    } catch (error) {
      // A stopped broadcast no longer reports failures for local input waiting behind it.
      if (!pending.blocked && active.get(id) === pending) {
        if (pending.input) onError(new Error("Pending terminal input was discarded."));
        else if (local) onError(error);
      }
      pending.blocked = true;
      if (!local) throw error;
    } finally {
      clearTimeout(timer);
      release(id, pending);
    }
  }

  function enqueue(id: number, input: string) {
    const pending = active.get(id);
    if (!pending) {
      void write(id, input, true);
      return;
    }
    if (pending.blocked) return;
    pending.bytes += utf8ByteLength(input);
    if (pending.bytes > maximumPendingBytes) {
      pending.blocked = true;
      onError(new Error("Terminal input buffer full. Pending input was discarded."));
      return;
    }
    pending.input += input;
  }

  function pendingWrite(id: number) {
    const pending = active.get(id);
    return pending?.writing?.then(() => {
      // A late success must not let a paste submit a partially discarded command.
      if (pending.blocked) throw new Error("Previous terminal input was discarded.");
    });
  }

  return {
    write,
    enqueue,
    reserveAll,
    pendingWrite,
    isBusy: (id: number) => active.has(id),
    retire: (id: number) => active.delete(id),
  };
}
