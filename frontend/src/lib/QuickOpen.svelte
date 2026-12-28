<script lang="ts">
  import Search from "@lucide/svelte/icons/search";
  import type { Connection } from "../../bindings/sshbrowse/internal/profile/models";
  import { parseDestination } from "./connections.svelte";
  import { errorMessage } from "./errors";
  import { isComposingKey } from "./formKeyboard";
  import { quickOpenResults, type QuickOpenRow } from "./quickOpenRanking";
  import { currentPlatform, shortcutLabel } from "./shortcuts";

  let {
    connections,
    canTile,
    onpick,
    onclose,
  }: {
    connections: Connection[];
    canTile: boolean;
    onpick: (connection: Connection | null, asTile: boolean) => void;
    onclose: () => void;
  } = $props();

  let dialog: HTMLDialogElement;
  let listbox: HTMLUListElement;
  let pressedBackdrop = false;
  let query = $state("");
  let results = $derived(quickOpenResults(connections, query));
  let rows = $derived(results.rows);
  let selected = $derived(results.selected);
  let error = $state("");
  const componentId = $props.id();
  const headingId = `${componentId}-heading`;
  const listboxId = `${componentId}-listbox`;
  const shortcutPlatform = currentPlatform();
  const newLocalShortcut = shortcutLabel("⌘⇧T", "Ctrl+Shift+T", shortcutPlatform);

  $effect(() => {
    if (!dialog.open) {
      dialog.showModal();
    }
  });

  export function dismiss() {
    if (dialog.open) {
      dialog.close();
    }
  }

  function isBackdrop(event: MouseEvent): boolean {
    if (event.target !== dialog) return false;
    // The browser targets the dialog for clicks on both its padding and backdrop.
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
  }

  $effect(() => {
    selected;
    rows;
    listbox?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  });

  async function pick(row: QuickOpenRow, asTile = false) {
    if (asTile && !canTile) return;
    try {
      const connection = row.kind === "saved" ? row.connection : await parseDestination(row.text);
      if (!dialog.open) return;
      dialog.close();
      onpick(connection, asTile);
    } catch (err) {
      error = errorMessage(err);
    }
  }

  function onkeydown(event: KeyboardEvent) {
    if (isComposingKey(event)) {
      return;
    }
    if (event.key === "ArrowDown" && rows.length > 0) {
      event.preventDefault();
      selected = Math.min(selected + 1, rows.length - 1);
    } else if (event.key === "ArrowUp" && rows.length > 0) {
      event.preventDefault();
      selected = Math.max(selected - 1, 0);
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (rows[selected]) {
        pick(rows[selected], event.shiftKey);
      }
    }
  }

  function optionId(row: QuickOpenRow): string {
    return `${componentId}-option-${row.kind === "connect" ? "connect" : `saved-${encodeURIComponent(row.connection.id)}`}`;
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events (the native dialog handles Escape) -->
<dialog
  bind:this={dialog}
  onclose={onclose}
  aria-labelledby={headingId}
  onpointerdown={(event) => (pressedBackdrop = event.button === 0 && isBackdrop(event))}
  onclick={(event) => {
    const clickedBackdrop = pressedBackdrop && isBackdrop(event);
    pressedBackdrop = false;
    if (clickedBackdrop) dismiss();
  }}
>
  <div class="heading">
    <h2 id={headingId}>Open session</h2>
    <p>Choose a saved connection or type a destination.</p>
  </div>
  <div class="search">
    <Search class="search-icon" size={16} />
    <!-- svelte-ignore a11y_autofocus -- a modal dialog is the one place autofocus is right -->
    <input
      bind:value={query}
      oninput={() => error = ""}
      {onkeydown}
      role="combobox"
      aria-label="Search connections or enter a host"
      aria-autocomplete="list"
      aria-haspopup="listbox"
      aria-expanded="true"
      aria-controls={listboxId}
      aria-activedescendant={rows[selected] ? optionId(rows[selected]) : undefined}
      placeholder="Search connections or enter a host"
      autofocus
      spellcheck="false"
    />
  </div>
  <!-- Keyboard handling lives on the input above; the list only mirrors it. -->
  <ul bind:this={listbox} id={listboxId} role="listbox" aria-label="Connection results">
    {#each rows as row, index (optionId(row))}
      <li
        id={optionId(row)}
        role="option"
        aria-selected={index === selected}
        class={{ selected: index === selected }}
        onmousedown={(event) => { if (event.button === 0) pick(row); }}
      >
        {#if row.kind === "connect"}
          <span class="row-copy">
            <span class="name">Connect to <b>{row.text}</b></span>
          </span>
        {:else}
          <span class="row-copy">
            <span class="name">{row.connection.name}</span>
            <span class="detail">{row.connection.user ? `${row.connection.user}@` : ""}{row.connection.host}{row.connection.port > 0 ? `:${row.connection.port}` : ""}</span>
          </span>
          {#if row.connection.folder}<span class="folder" title={row.connection.folder}>{row.connection.folder}</span>{/if}
        {/if}
      </li>
    {/each}
    {#if rows.length === 0}
      <li class="none">No saved connections</li>
    {/if}
  </ul>
  {#if error}<p class="error">{error}</p>{/if}
  <div class="footer">
    <span>↑↓ Navigate</span><span>↵ New tab</span><span>Esc Close</span>
    {#if canTile}
      <button disabled={!rows[selected]} onclick={() => pick(rows[selected], true)} aria-keyshortcuts="Shift+Enter">Add tile ⇧↵</button>
    {/if}
    <button onclick={() => { dialog.close(); onpick(null, false); }} title={`New local terminal (${newLocalShortcut})`}>Local terminal</button>
  </div>
</dialog>

<style>
  dialog {
    width: min(520px, calc(100vw - 32px));
    margin-top: 10vh;
    padding: 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-dialog);
    background: var(--surface-overlay);
    color: var(--text-primary);
    font: var(--ui-font-body) var(--font-ui);
    box-shadow: var(--shadow-panel);
  }
  dialog::backdrop {
    background: var(--overlay-backdrop-soft);
  }
  .heading {
    margin: 0 2px 12px;
  }
  h2 {
    margin: 0;
    color: var(--text-primary);
    font-size: var(--ui-font-body);
    font-weight: 500;
  }
  p {
    margin: 4px 0 0;
    color: var(--text-muted);
    font-size: var(--ui-font-small);
  }
  .search {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 11px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--input-surface);
  }
  .search:focus-within {
    border-color: var(--focus-ring);
    box-shadow: 0 0 0 2px var(--focus-ring);
  }
  .search :global(.search-icon) {
    color: var(--text-muted);
  }
  input {
    width: 100%;
    box-sizing: border-box;
    min-width: 0;
    font: var(--ui-font-body) var(--font-ui);
    padding: 11px 0;
    border: 0;
    background: transparent;
    color: var(--text-primary);
    outline: none;
  }
  .search input:focus-visible {
    outline: none;
  }
  ul {
    list-style: none;
    margin: 12px 0 0;
    padding: 0;
    max-height: min(360px, 45vh);
    overflow-y: auto;
  }
  li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    min-height: 42px;
    padding: 6px 10px;
    border: 1px solid transparent;
    border-radius: var(--radius-control);
    cursor: default;
  }
  li:hover { background: var(--control-hover); }
  li.selected {
    background: var(--selection);
    box-shadow: inset 3px 0 var(--accent);
    border-color: var(--focus-ring);
    color: var(--text-primary);
  }
  .row-copy {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .detail {
    overflow: hidden;
    color: var(--text-muted);
    font-size: var(--ui-font-small);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .folder {
    flex: 0 1 auto;
    min-width: 0;
    max-width: min(40%, 180px);
    margin-left: 12px;
    color: var(--text-muted);
    font-size: var(--ui-font-tiny);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none {
    color: var(--text-muted);
  }
  .error {
    margin: 6px 10px 2px;
    color: var(--status-error);
    font-size: var(--ui-font-small);
  }
  .footer {
    display: flex;
    gap: 14px;
    margin: 12px 2px 0;
    color: var(--text-muted);
    font-size: var(--ui-font-tiny);
    align-items: center;
    flex-wrap: wrap;
  }
  .footer button:first-of-type {
    margin-left: auto;
  }
  .footer button {
    padding: 4px 7px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--text-secondary);
    font: inherit;
  }
  .footer button:disabled { opacity: .5; }
  .footer button:hover:not(:disabled) {
    background: var(--control-hover);
    color: var(--text-primary);
  }
</style>
