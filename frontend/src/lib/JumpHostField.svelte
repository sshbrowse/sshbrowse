<script lang="ts">
  import { tick } from "svelte";
  import Check from "@lucide/svelte/icons/check";
  import Folder from "@lucide/svelte/icons/folder";
  import Server from "@lucide/svelte/icons/server";
  import SquareTerminal from "@lucide/svelte/icons/square-terminal";
  import Search from "@lucide/svelte/icons/search";
  import type { Connection } from "../../bindings/sshbrowse/internal/profile/models";
  import { jumpHostMatches, type JumpMethod } from "./connectionForm";
  import { isComposingKey } from "./formKeyboard";
  import { connectionAddress } from "./sidebarActions";

  let {
    connection = $bindable(),
    method = $bindable(),
    picking = $bindable(),
    portText,
    connections,
    disabled,
    error,
    onback,
    onrawkeydown,
  }: {
    connection: Connection;
    method: JumpMethod;
    picking: boolean;
    portText: string;
    connections: Connection[];
    disabled: boolean;
    error: string;
    onback: () => void;
    onrawkeydown: (event: KeyboardEvent) => void;
  } = $props();

  const methods: JumpMethod[] = ["SSH config", "Saved host", "ProxyJump"];
  let input = $state<HTMLInputElement>();
  let list = $state<HTMLUListElement>();
  let search = $state("");
  let terms = $derived(search.toLowerCase().split(/\s+/).filter(Boolean));
  let selected = $derived(connections.find((item) => item.id === connection.jumpConnectionId));
  let matches = $derived(jumpHostMatches(connections, connection.id, terms));
  // Browsing results must never change the saved route until an explicit pick.
  let cursor = $state(0);
  let active = $derived(matches[cursor]);

  function setSearch(value: string) {
    search = value;
    cursor = terms.length || !selected ? 0 : Math.max(0, matches.indexOf(selected));
  }

  $effect(() => {
    if (picking && active) {
      list?.children[cursor]?.scrollIntoView({ block: "nearest" });
    }
  });

  async function changeMethod(value: JumpMethod) {
    if (value === "Saved host") {
      setSearch("");
      picking = true;
    } else {
      method = value;
      if (value === "SSH config") return;
    }
    await tick();
    input?.focus();
  }

  function pick(item: Connection) {
    if (disabled) return;
    connection.jumpConnectionId = item.id;
    method = "Saved host";
    onback();
  }

  function navigate(event: KeyboardEvent) {
    if (isComposingKey(event)) return;
    switch (event.key) {
      case "ArrowDown":
        cursor = Math.min(cursor + 1, Math.max(0, matches.length - 1));
        break;
      case "ArrowUp":
        cursor = Math.max(cursor - 1, 0);
        break;
      case "Enter":
        if (active) pick(active);
        break;
      case "Escape":
        onback();
        break;
      default:
        return;
    }
    event.preventDefault();
  }
</script>

{#snippet highlighted(text: string)}
  {const lower = $derived(text.toLowerCase())}
  {const term = $derived(terms.find((part) => lower.includes(part)))}
  {#if term}
    {const index = $derived(lower.indexOf(term))}
    {text.slice(0, index)}<mark>{text.slice(index, index + term.length)}</mark>{text.slice(index + term.length)}
  {:else}
    {text}
  {/if}
{/snippet}

{#if picking}
  <div class="search">
    <Search size={16} />
    <input id="jump" type="search" bind:this={input} bind:value={() => search, setSearch} {disabled} onkeydown={navigate}
      role="combobox" aria-label="Search saved jump hosts" aria-autocomplete="list" aria-expanded="true"
      aria-controls="jump-results" aria-activedescendant={active ? "jump-" + active.id : undefined}
      placeholder="Search name, host, user or folder" spellcheck="false" autocomplete="off" />
    <button type="button" onclick={onback}>Back</button>
  </div>
  <ul id="jump-results" bind:this={list} role="listbox" aria-label="Saved jump hosts">
    {#each matches as item, index (item.id)}
      <!-- svelte-ignore a11y_click_events_have_key_events -- keyboard focus stays in the combobox -->
      <li id={"jump-" + item.id} role="option" aria-selected={item === selected} class={{ active: cursor === index }}
        onmousedown={(event) => event.preventDefault()} onclick={() => pick(item)}>
        <span class="copy">
          <strong>{@render highlighted(item.name)}{#if item === selected} <Check size={14} />{/if}</strong>
          <span class="address">{@render highlighted(connectionAddress(item))}</span>
        </span>
        {#if item.folder}
          <span class="location" title={item.folder}><Folder size={14} /><span>{@render highlighted(item.folder)}</span></span>
        {/if}
      </li>
    {:else}
      <li class="empty" role="presentation">{terms.length ? "No matching hosts" : "No other saved connections"}</li>
    {/each}
  </ul>
  <div class="hints">
    <span role="status">{matches.length} {terms.length ? (matches.length === 1 ? "match" : "matches") : (matches.length === 1 ? "saved host" : "saved hosts")}</span>
    <span>↑↓ Navigate　↵ Choose　Esc Back</span>
  </div>
{:else}
  <div class="method">
    <strong>Connect via</strong>
    <div class="segments" role="group" aria-label="Jump host method">
      {#each methods as value}
        <button type="button" id={method === "SSH config" && value === "Saved host" ? "jump" : undefined}
          aria-pressed={method === value} {disabled} onclick={() => changeMethod(value)}>{value}</button>
      {/each}
    </div>
  </div>

  {#if method === "SSH config"}
    <p>OpenSSH uses the routing settings in your SSH config.</p>
  {:else if method === "ProxyJump"}
    <label class="field" for="jump">SSH alias or ProxyJump route
      <input id="jump" bind:this={input} class="technical" bind:value={connection.jumpHost} spellcheck="false"
        placeholder="user@gateway:22" aria-describedby={error ? "jump-error" : "jump-hint"} aria-invalid={!!error} {disabled} onkeydown={onrawkeydown} />
    </label>
    <p id="jump-hint">Use <code>[user@]host[:port]</code>. Separate multiple hosts with commas.</p>
  {:else}
    <div class="route" role="status">
      <div class="hop">
        <span class="icon"><Server size={17} /></span>
        <div>
          <small>Jump host</small>
          {#if selected}
            <div class="name">
              <strong>{selected.name}</strong>
              {#if selected.folder}<span class="location"><Folder size={14} />{selected.folder}</span>{/if}
            </div>
            <span class="address">{connectionAddress(selected)}</span>
          {:else}
            <p class="unavailable">Saved jump connection unavailable. Choose another host.</p>
          {/if}
        </div>
        <button id="jump" type="button" {disabled} onclick={() => changeMethod("Saved host")}>Change…</button>
      </div>
      <div class="hop">
        <span class="icon"><SquareTerminal size={17} /></span>
        <div>
          <small>Destination</small>
          <strong>{connection.name.trim() || connection.host.trim() || "New connection"}</strong>
          <span class="address">{connection.host.trim()
            ? connectionAddress({ user: connection.user.trim(), host: connection.host.trim(), port: Number(portText) })
            : "Enter a host in General"}</span>
        </div>
      </div>
    </div>
  {/if}
  {#if error}<p id="jump-error" class="unavailable" role="alert">{error}</p>{/if}
{/if}

<style>
  .method, .hop, .name, .location, .search, .hints, li {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .method, .hints, li { justify-content: space-between; }
  .method, .name, .hints { flex-wrap: wrap; }
  strong { font-weight: 500; }
  .method, li { font-size: var(--ui-font-tab); }
  .route {
    background: color-mix(in srgb, var(--surface-overlay), var(--input-surface) 30%);
    border: 1px solid var(--border);
    border-radius: var(--radius-panel);
    padding: 0 16px;
  }
  .hop {
    position: relative;
    min-height: 98px;
    gap: 14px;
    padding: 12px 0;
    overflow-wrap: anywhere;
  }
  .hop + .hop::before {
    content: "";
    position: absolute;
    top: 0;
    left: 48px;
    right: 0;
    border-top: 1px solid var(--border);
  }
  .hop::after {
    content: "";
    position: absolute;
    left: 16px;
    bottom: 0;
    height: calc(50% - 17px);
    border-left: 1px solid var(--border);
  }
  .hop + .hop::after { top: 0; }
  .icon {
    display: grid;
    place-items: center;
    flex: none;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    color: var(--accent);
    background: var(--selection);
    border: 1px solid var(--border);
  }
  .hop:first-child .icon {
    color: var(--configured);
    background: color-mix(in srgb, currentColor 12%, var(--input-surface));
    border-color: color-mix(in srgb, currentColor 30%, var(--input-surface));
  }
  .route .hop button { margin-left: auto; background: var(--selection); }
  .hop strong { font-size: 15px; font-weight: 600; }
  .hop small, .hop .address { display: block; line-height: 1.65; }
  .hop small { color: var(--text-muted); }
  li strong :global(svg) { margin-left: 4px; color: var(--configured); vertical-align: middle; }
  .address, .location, .hints, .empty {
    color: var(--text-muted);
    font-size: var(--ui-font-small);
  }
  .address { font-family: ui-monospace, "SF Mono", Menlo, monospace; }
  .location { gap: 5px; }
  .search { position: relative; }
  .search :global(svg) {
    position: absolute;
    left: 11px;
    color: var(--text-muted);
  }
  .search input[type="search"] { padding-left: 35px; }
  .search button[type="button"] { border-color: transparent; }
  ul {
    list-style: none;
    margin: 0;
    padding: 3px;
    min-height: 96px;
    flex: 1;
    overflow-y: auto;
    border-radius: var(--radius-control);
    border: 1px solid var(--border);
    background: var(--input-surface);
    scrollbar-color: var(--border) transparent;
  }
  li { border-radius: 5px; padding: 5px 10px; min-height: 44px; cursor: default; }
  li:hover { background: var(--control-hover); }
  li.active { background: color-mix(in srgb, var(--selection), var(--accent) 12%); box-shadow: inset 2px 0 var(--active-tab); }
  .copy { display: grid; flex: 1; min-width: 0; }
  li .location { max-width: 42%; }
  .copy > *, li .location span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  mark { color: var(--configured); background: transparent; font-weight: 600; }
  .empty { justify-content: center; }
  .unavailable { margin: 0; color: var(--status-error); font-size: var(--ui-font-small); }
  .hints { font-size: var(--ui-font-tiny); }
  @container (max-width: 470px) {
    .route { padding: 0 10px; }
    .hop { gap: 8px; min-height: 84px; }
    .hop button { position: absolute; top: 10px; right: 0; }
    .hop:first-child small { min-height: 34px; }
    .hop + .hop::before { left: 42px; }
    li { flex-wrap: wrap; gap: 2px; }
    .copy { flex-basis: 100%; }
    li .location { max-width: 100%; }
  }
  @container (max-width: 380px) {
    .method strong { display: none; }
    .segments { width: 100%; }
    .method .segments button { flex: 1; }
    .address { font-size: var(--ui-font-tiny); }
  }
</style>
