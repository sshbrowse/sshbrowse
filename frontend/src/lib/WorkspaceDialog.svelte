<script lang="ts">
  import { tick } from "svelte";
  import X from "@lucide/svelte/icons/x";
  import type { Connection } from "../../bindings/sshbrowse/internal/profile/models";
  import { workspaceSummary, type SavedLayout, type SavedWorkspace } from "./savedWorkspaces";
  import { errorMessage } from "./errors";

  let { workspaces, current, connections, onsave, onrename, ondelete, onopen, onclose }: {
    workspaces: SavedWorkspace[];
    current: SavedLayout;
    connections: Connection[];
    onsave: (name: string) => Promise<void>;
    onrename: (id: string, name: string) => Promise<void>;
    ondelete: (id: string) => Promise<void>;
    onopen: (layout: SavedLayout) => Promise<void>;
    onclose: () => void;
  } = $props();

  type Action = { kind: "open" | "rename" | "delete"; workspace: SavedWorkspace };
  let action = $state<Action | null>(null);
  let name = $state("");
  let renamedName = $state("");
  let error = $state("");
  let busy = $state(false);
  let dialog: HTMLDialogElement;
  let summary = $derived(action?.kind === "open" ? workspaceSummary(action.workspace.layout, connections) : null);
  let currentSummary = $derived(workspaceSummary(current, connections));

  $effect(() => { if (!dialog.open) dialog.showModal(); });
  $effect(() => {
    const selected = action;
    if (busy) return;
    tick().then(() => {
      if (!dialog.open || busy || action !== selected) return;
      const selector = selected?.kind === "rename" ? "#renamed-workspace"
        : selected ? 'button[type="submit"]' : "#workspace-name";
      dialog.querySelector<HTMLInputElement | HTMLButtonElement>(selector)?.focus();
    });
  });
  export function dismiss() { if (!busy && dialog.open) dialog.close(); }
  function choose(next: Action) {
    action = next;
    error = "";
    if (next.kind === "rename") renamedName = next.workspace.name;
  }
  async function run(operation: () => Promise<void>, close = false) {
    if (busy) return;
    busy = true;
    error = "";
    try {
      await operation();
      action = null;
      name = "";
      if (close) dialog.close();
    } catch (err) { error = errorMessage(err); }
    finally { busy = false; }
  }
  function confirm() {
    const selected = action;
    if (!selected) return;
    switch (selected.kind) {
      case "open": return run(() => onopen(selected.workspace.layout), true);
      case "rename": return run(() => onrename(selected.workspace.id, renamedName));
      case "delete": return run(() => ondelete(selected.workspace.id));
    }
  }
</script>

<dialog bind:this={dialog} onclose={onclose} oncancel={(event) => { if (busy) event.preventDefault(); }} aria-labelledby="workspace-heading">
  <header>
    <h2 id="workspace-heading">Saved layouts</h2>
    <button type="button" class="close" aria-label="Close saved layouts" onclick={dismiss} disabled={busy}><X size={16} /></button>
  </header>
  <div class="body">
    {#if action}
      <form onsubmit={(event) => { event.preventDefault(); confirm(); }}>
        {#if action.kind === "open"}
          <h3>Open “{action.workspace.name}”?</h3>
          {#if summary}
            <p>
              {summary.tabs} new {summary.tabs === 1 ? "tab" : "tabs"}
              {#if summary.remote} · {summary.remote} SSH/SFTP {summary.remote === 1 ? "session" : "sessions"}{/if}
              {#if summary.local} · {summary.local} local {summary.local === 1 ? "terminal" : "terminals"}{/if}
            </p>
            {#if summary.unavailable}<p>{summary.unavailable} {summary.unavailable === 1 ? "pane unavailable" : "panes unavailable"} due to missing or unsaved connections.</p>{/if}
            <p>Existing sessions stay open.{summary.remote ? " New connections use current saved settings." : ""}</p>
          {/if}
        {:else if action.kind === "rename"}
          <h3>Rename “{action.workspace.name}”</h3>
          <label for="renamed-workspace">Name</label>
          <input id="renamed-workspace" bind:value={renamedName} required maxlength="100" autocomplete="off" />
        {:else if action.kind === "delete"}
          <h3>Delete “{action.workspace.name}”?</h3>
          <p>Existing sessions stay open.</p>
        {/if}
        <div class="actions">
          <button type="button" disabled={busy} onclick={() => { action = null; error = ""; }}>Back</button>
          <button type="submit" class="primary" disabled={busy}>
            {action.kind === "open" ? "Open layout" : action.kind === "rename" ? "Rename" : "Delete layout"}
          </button>
        </div>
      </form>
    {:else}
      <form onsubmit={(event) => { event.preventDefault(); run(() => onsave(name)); }}>
        <label for="workspace-name">Layout name</label>
        <!-- svelte-ignore a11y_autofocus -- initial focus belongs inside this modal -->
        <input id="workspace-name" bind:value={name} required maxlength="100" autocomplete="off" autofocus />
        <p>{current.tabs.length ? "Reopen all tabs and tiles with fresh sessions." : "Open a tab to save a layout."}</p>
        {#if currentSummary.unavailable}<p>{currentSummary.unavailable} {currentSummary.unavailable === 1 ? "session won’t start" : "sessions won’t start"} without saved connections.</p>{/if}
        <div class="actions"><button type="submit" class="primary" disabled={busy || current.tabs.length === 0}>Save layout</button></div>
      </form>
      <section aria-label="Saved layouts">
        {#if workspaces.length === 0}<p>No saved layouts yet.</p>{/if}
        <ul>
          {#each workspaces as workspace (workspace.id)}
            <li>
              <span class="name">{workspace.name}</span>
              <button disabled={busy} aria-label={`Open ${workspace.name}`} onclick={() => choose({ kind: "open", workspace })}>Open…</button>
              <button disabled={busy} aria-label={`Rename ${workspace.name}`} onclick={() => choose({ kind: "rename", workspace })}>Rename…</button>
              <button disabled={busy} aria-label={`Delete ${workspace.name}`} onclick={() => choose({ kind: "delete", workspace })}>Delete…</button>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
  </div>
</dialog>

<style>
  dialog { width: min(580px, calc(100vw - 32px)); max-height: calc(100vh - 48px); box-sizing: border-box; padding: 0; border: 1px solid var(--border); border-radius: var(--radius-dialog); background: var(--surface-overlay); color: var(--text-primary); font: var(--ui-font-body) var(--font-ui); box-shadow: var(--shadow-panel); overflow: auto; }
  dialog::backdrop { background: var(--overlay-backdrop); }
  header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 15px 18px; }
  h2 { margin: 0; font-size: var(--ui-font-heading); font-weight: 500; }
  h3 { margin: 0 0 10px; font-size: var(--ui-font-body); font-weight: 500; }
  .body { padding: 0 18px 18px; }
  section, form { margin: 0; padding: 14px 0; }
  form + section { border-top: 1px solid var(--border); }
  p { margin: 8px 0; color: var(--text-secondary); line-height: 1.45; }
  label { display: block; margin-bottom: 6px; color: var(--text-secondary); }
  input { width: 100%; box-sizing: border-box; min-height: 36px; padding: 7px 9px; border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--input-surface); color: var(--text-primary); font: inherit; }
  ul { padding: 0; margin: 0; list-style: none; }
  li { display: flex; align-items: center; gap: 6px; padding: 6px 0; }
  .name { flex: 1; overflow: hidden; text-overflow: ellipsis; }
  button { min-height: 30px; padding: 0 10px; border: 1px solid var(--border); border-radius: var(--radius-control); background: var(--surface-raised); color: var(--text-primary); font: inherit; }
  button:hover:not(:disabled) { background: var(--control-hover); }
  button:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px; }
  .close { display: grid; place-items: center; padding: 0; width: 30px; border: 0; background: transparent; color: var(--text-muted); }
  .actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
  .primary { border-color: var(--accent); background: var(--accent); color: var(--accent-foreground); }
  .primary:hover:not(:disabled) { background: var(--accent-hover); }
  .error { color: var(--status-error); }
</style>
