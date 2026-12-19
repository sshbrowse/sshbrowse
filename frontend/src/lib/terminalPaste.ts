export interface PacedPasteProgress {
  sent: number;
  total: number;
}

function waitBetweenLines(delayMs: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(finish, delayMs);
    signal.addEventListener("abort", finish, { once: true });

    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
  });
}

export async function sendPacedPaste(
  text: string,
  delayMs: number,
  signal: AbortSignal,
  write: (line: string) => Promise<boolean>,
  progress: (value: PacedPasteProgress) => void,
): Promise<void> {
  const normalized = text.replace(/\r?\n/g, "\r");
  // Explicitly submit the final line even if the clipboard omitted its newline.
  const input = normalized && !normalized.endsWith("\r") ? normalized + "\r" : normalized;
  let total = 0;
  for (const _ of input.matchAll(/\r/g)) total++;
  progress({ sent: 0, total });

  let sent = 0;
  let offset = 0;
  while (!signal.aborted && offset < input.length) {
    const end = input.indexOf("\r", offset) + 1;
    if (!await write(input.slice(offset, end))) break;
    offset = end;
    progress({ sent: ++sent, total });
    if (!signal.aborted && offset < input.length) {
      await waitBetweenLines(delayMs, signal);
    }
  }
}

export async function writePasteWithTimeout(
  pending: Promise<unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      pending,
      new Promise<void>((resolve, reject) => {
        onAbort = resolve;
        signal?.addEventListener("abort", onAbort, { once: true });
        timer = setTimeout(() => reject(new Error("Terminal write timed out. Close the terminal if it stays unresponsive.")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}
