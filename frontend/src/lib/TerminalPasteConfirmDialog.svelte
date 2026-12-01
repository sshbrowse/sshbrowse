<script lang="ts">
  import { untrack } from "svelte";
  import { normalizeTerminalPasteDelay, terminalPasteDelayMaximumMs } from "./storage";
  import { logicalLineCount } from "./terminalInput";

  let {
    text,
    sessionLabel,
    recipientCount,
    initialDelayMs,
    onclose,
  }: {
    text: string;
    sessionLabel: string;
    recipientCount: number | null;
    initialDelayMs: number | null;
    onclose: (text: string | null, disableWarnings: boolean, delayMs: number | null) => void;
  } = $props();

  let dialog: HTMLDialogElement;
  // Each paste mounts a new dialog; keep edits local until confirmation.
  let editedText = $state(untrack(() => text));
  let lineCount = $derived(logicalLineCount(editedText));
  let disableWarnings = $state(false);
  let delayDraft = $state<number | undefined>(untrack(() => initialDelayMs ?? undefined));
  let paced = $state(false);
  let useDelay = $derived(initialDelayMs !== null && paced);
  let sendDelayMs = $derived(normalizeTerminalPasteDelay(delayDraft ?? 0));

  $effect(() => {
    if (!dialog.open) {
      dialog.showModal();
    }
  });

  function closeWithoutPasting() {
    if (dialog.open) {
      dialog.close();
    }
  }

  function finish() {
    const confirmed = dialog.returnValue === "paste" && (!useDelay || sendDelayMs > 0);
    onclose(confirmed ? editedText : null, disableWarnings, useDelay ? sendDelayMs : null);
  }
</script>

<dialog bind:this={dialog} onclose={finish} aria-labelledby="paste-confirm-heading">
  <form method="dialog">
    <header>
      <h2 id="paste-confirm-heading">Paste into {recipientCount === null ? sessionLabel : `${recipientCount} sessions`}?</h2>
    </header>
    <div class="body">
      <label class="text-label" for="paste-text">{lineCount} {lineCount === 1 ? "line" : "lines"} to paste</label>
      <textarea
        id="paste-text"
        bind:value={editedText}
        rows={Math.min(Math.max(lineCount, 5), 18)}
        wrap="off"
        spellcheck="false"
        autocapitalize="off"
        autocomplete="off"
      ></textarea>
    </div>
    <div class="options">
      <p class="warning" id="paste-warning">{useDelay ? "Presses Enter after each line, including the last." : "Line breaks can execute commands."}</p>
      {#if initialDelayMs === null}
        <label class="opt-out"><input type="checkbox" bind:checked={disableWarnings} /> Don't show these warnings again</label>
      {:else}
        <div class="line-delay">
          <label><input type="checkbox" bind:checked={paced} aria-describedby="paste-warning" /> Line send delay</label>
          <input type="number" aria-label="Line send delay (ms)" min="1" max={terminalPasteDelayMaximumMs} step="1" bind:value={delayDraft} disabled={!useDelay} required />
          <span aria-hidden="true">ms</span>
        </div>
      {/if}
    </div>
    <footer>
      <button type="button" onclick={closeWithoutPasting}>Cancel</button>
      <!-- svelte-ignore a11y_autofocus -- Focus the confirmation action. -->
      <button type="submit" value="paste" class="primary" disabled={editedText.length === 0 || (useDelay && sendDelayMs === 0)} autofocus>Paste</button>
    </footer>
  </form>
</dialog>

<style>
  dialog {
    width: min(960px, calc(100vw - 32px));
    box-sizing: border-box;
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-dialog);
    background: var(--surface-overlay);
    color: var(--text-primary);
    font: var(--ui-font-body) var(--font-ui);
    box-shadow: var(--shadow-panel);
    overflow: hidden;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  dialog::backdrop {
    background: var(--overlay-backdrop);
  }
  form {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    margin: 0;
  }
  header {
    flex: none;
    padding: 15px 18px;
  }
  h2 {
    margin: 0;
    font-size: var(--ui-font-dialog-title);
    font-weight: 500;
    letter-spacing: -0.02em;
    overflow-wrap: anywhere;
  }
  .body {
    flex: 1 1 auto;
    min-height: 0;
    padding: 0 18px 12px;
    overflow: auto;
  }
  .options {
    flex: none;
    padding: 0 18px;
  }
  .text-label {
    display: block;
    margin-bottom: 6px;
    color: var(--text-secondary);
    font-size: var(--ui-font-small);
  }
  textarea {
    display: block;
    width: 100%;
    box-sizing: border-box;
    min-height: 80px;
    max-height: min(50dvh, 440px);
    padding: 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--surface);
    color: var(--text-primary);
    font: var(--ui-font-small)/1.45 ui-monospace, "SF Mono", Menlo, monospace;
    white-space: pre;
    overflow: auto;
    resize: vertical;
  }
  .warning {
    margin: 0;
    color: var(--status-warning);
    font-size: var(--ui-font-small);
    line-height: 1.45;
  }
  .line-delay {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
    font-size: var(--ui-font-small);
  }
  .line-delay label {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .line-delay label input { margin: 0; }
  .line-delay input[type="number"] {
    width: 7em;
    padding: 5px 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--surface);
    color: var(--text-primary);
    font: inherit;
  }
  .opt-out {
    display: flex;
    gap: 7px;
    align-items: center;
    margin-top: 12px;
    color: var(--text-secondary);
    font-size: var(--ui-font-small);
  }
  .opt-out input {
    margin: 0;
  }
  footer {
    display: flex;
    flex: none;
    justify-content: flex-end;
    gap: 8px;
    padding: 12px 18px;
  }
  button {
    min-height: 30px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--surface);
    color: var(--text-primary);
    font: inherit;
    cursor: default;
  }
  button:hover:not(:disabled) {
    background: var(--control-hover);
  }
  button:disabled {
    opacity: 0.5;
  }
  button.primary {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-foreground);
    font-weight: 500;
  }
  button.primary:hover:not(:disabled) {
    background: var(--accent-hover);
  }
</style>
