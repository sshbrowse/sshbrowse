<script lang="ts">
  import { connectionDialogBounds, jumpRoute, type JumpMethod } from "./connectionForm";
  import JumpHostField from "./JumpHostField.svelte";
  import { tick, untrack } from "svelte";
  import SquareTerminal from "@lucide/svelte/icons/square-terminal";
  import Folder from "@lucide/svelte/icons/folder";
  import X from "@lucide/svelte/icons/x";
  import * as ConnectionsService from "../../bindings/sshbrowse/internal/app/connections";
  import type { Connection } from "../../bindings/sshbrowse/internal/profile/models";
  import { parseDestination, type ConnectionFormMode } from "./connections.svelte";
  import { errorMessage } from "./errors";
  import { shouldSaveOnEnter, type FormEnterTarget } from "./formKeyboard";

  let {
    connection,
    mode,
    folders,
    connections,
    interfaceScale,
    onsave,
    onconnect,
    ondelete,
    onclose,
  }: {
    connection: Connection;
    mode: ConnectionFormMode;
    folders: string[];
    connections: Connection[];
    interfaceScale: number;
    onsave: (connection: Connection) => Promise<Connection>;
    onconnect: (connection: Connection) => void;
    ondelete: (id: string) => Promise<void>;
    onclose: () => void;
  } = $props();

  let viewportWidth = $state(window.innerWidth);
  let viewportHeight = $state(window.innerHeight);

  let dialogBounds = $derived(connectionDialogBounds(viewportWidth, viewportHeight, interfaceScale));

  let dialog: HTMLDialogElement;
  let form: HTMLFormElement;
  let saveButton: HTMLButtonElement;
  // Edits happen on a copy so Cancel leaves the original untouched. The form is
  // mounted fresh per connection, so only the initial value matters; untrack
  // tells Svelte that is intended.
  const initial = untrack(() => $state.snapshot(connection));
  let draft = $state<Connection>(structuredClone(initial));
  // Port is edited as text so an unset port shows as empty, not 0.
  let portText = $state(initial.port > 0 ? String(initial.port) : "");
  const tunnels = [
    { field: "localForwards", label: "Local", flag: "-L", example: "8080:localhost:80" },
    { field: "remoteForwards", label: "Remote", flag: "-R", example: "9090:localhost:90" },
    { field: "dynamicForwards", label: "Dynamic", flag: "-D", example: "1080" },
  ] as const;
  const initialForwards = {
    localForwards: (initial.localForwards ?? []).join("\n"),
    remoteForwards: (initial.remoteForwards ?? []).join("\n"),
    dynamicForwards: (initial.dynamicForwards ?? []).join("\n"),
  };
  let forwards = $state({ ...initialForwards });
  let tunnel = $state.raw(tunnels.find(({ field }) => initial[field]?.length) ?? tunnels[0]);
  const initialMethod: JumpMethod = initial.jumpConnectionId ? "Saved host" : initial.jumpHost ? "ProxyJump" : "SSH config";
  const initialRoute = jumpRoute(initialMethod, initial);
  let method = $state<JumpMethod>(initialMethod);
  let picking = $state(false);
  let route = $derived(jumpRoute(method, draft));
  let error = $state("");
  let hostError = $state("");
  let portError = $state("");
  let validateJump = $state(false);
  let jumpError = $derived(validateJump && method === "ProxyJump" && !route.jumpHost
    ? "Enter a ProxyJump route or choose SSH config." : "");
  let submitting = $state(false);
  let choosingIdentity = $state(false);
  let folderEnterPending = false;

  // A duplicate creates a new saved profile too; keep its existing connect action.
  let canConnectAfterSave = $derived(mode === "new" || mode === "duplicate");
  const headings: Record<ConnectionFormMode, string> = {
    new: "New connection",
    edit: "Edit connection",
    bookmark: "Save connection",
    duplicate: "Duplicate connection",
  };
  const tabs = ["General", "Jump host", "Forwarding", "Session"] as const;
  type Tab = typeof tabs[number];
  let tab = $state<Tab>("General");
  let changedForwards = $derived(tunnels.filter(({ field }) =>
    cleanForwardText(forwards[field]) !== cleanForwardText(initialForwards[field])
  ));
  let changed = $derived({
    General: false,
    "Jump host": method !== initialMethod || route.jumpHost !== initialRoute.jumpHost
      || route.jumpConnectionId !== initialRoute.jumpConnectionId,
    Forwarding: draft.x11Forwarding !== initial.x11Forwarding || changedForwards.length > 0,
    Session: draft.identityFile.trim() !== initial.identityFile.trim()
      || draft.agentForwarding !== initial.agentForwarding || !!draft.logOutput !== !!initial.logOutput,
  });

  // The profile store trims each forwarding spec and drops blank lines.
  function cleanForwardText(text: string) {
    return text.split("\n").map((line) => line.trim()).filter(Boolean).join("\n");
  }

  function selectTab(value: Tab) {
    if (value !== tab) picking = false;
    tab = value;
  }

  function closePicker() {
    picking = false;
    focusField("jump");
  }

  function navigateTabs(event: KeyboardEvent) {
    const index = tabs.indexOf(tab);
    switch (event.key) {
      case "ArrowLeft": selectTab(tabs[(index + tabs.length - 1) % tabs.length]); break;
      case "ArrowRight": selectTab(tabs[(index + 1) % tabs.length]); break;
      case "Home": selectTab(tabs[0]); break;
      case "End": selectTab(tabs[tabs.length - 1]); break;
      default: return;
    }
    event.preventDefault();
    form.querySelector<HTMLButtonElement>("#tab-" + tabs.indexOf(tab))?.focus();
  }

  $effect(() => {
    dialog.showModal();
  });

  export function dismiss() {
    if (!submitting && !choosingIdentity && dialog.open) {
      dialog.close();
    }
  }

  // Keep existing SSH aliases literal unless the user changes Host. The picker
  // parser also understands bracketed IPv6 and usernames containing @.
  async function expandHost() {
    const text = draft.host;
    if (text === initial.host || !/[@:\[]/.test(text)) return;
    const user = draft.user;
    const port = portText;
    try {
      const parsed = await parseDestination(text);
      if (draft.host !== text) return;
      hostError = "";
      draft.host = parsed.host;
      if (parsed.user && draft.user === user) draft.user = parsed.user;
      if (parsed.port && portText === port) {
        portText = String(parsed.port);
        portError = "";
      }
    } catch (err) {
      if (draft.host === text) hostError = errorMessage(err);
    }
  }

  async function hostChanged(event: Event) {
    hostError = "";
    if (event instanceof InputEvent && event.inputType === "insertFromPaste") {
      await tick();
      await expandHost();
    }
  }

  async function focusField(field: "host" | "port" | "jump") {
    tab = field === "jump" ? "Jump host" : "General";
    await tick();
    form.querySelector<HTMLElement>("#" + field)?.focus();
  }

  function saveOnEnter(event: KeyboardEvent) {
    const target = event.target;
    const enterTarget: FormEnterTarget =
      target instanceof HTMLInputElement
        ? { kind: "input", type: target.type, hasDatalist: target.list !== null }
        : target instanceof HTMLTextAreaElement
          ? { kind: "textarea" }
          : target instanceof HTMLButtonElement
            ? { kind: "button" }
            : null;
    if (event.key === "Enter" && enterTarget?.kind === "input" && enterTarget.hasDatalist) {
      // Let the browser accept a folder suggestion. Cancel any implicit form
      // submission from this key without cancelling the input's native action.
      folderEnterPending = true;
      setTimeout(() => { folderEnterPending = false; }, 0);
      return;
    }
    if (!shouldSaveOnEnter(event, enterTarget)) {
      return;
    }
    event.preventDefault();
    form.requestSubmit(saveButton);
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (folderEnterPending || picking || submitting || choosingIdentity) return;
    const connectAfterSave = canConnectAfterSave && event.submitter instanceof HTMLButtonElement
      && event.submitter.dataset.connect === "true";
    submitting = true;
    error = "";
    try {
      await expandHost();
      if (!draft.host.trim()) hostError = "Host is required.";
      if (hostError) return focusField("host");
      const port = portText.trim();
      if (port && (!/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535)) {
        portError = "Use 1 to 65535.";
        return focusField("port");
      }
      validateJump = true;
      if (jumpError) return focusField("jump");

      const connection = { ...$state.snapshot(draft), ...route, host: draft.host.trim(), port: Number(port) };
      for (const { field } of tunnels) connection[field] = forwards[field].split("\n");
      const saved = await onsave(connection);
      // Let the native dialog restore focus before selecting the new terminal.
      dialog.close();
      if (connectAfterSave) onconnect(saved);
    } catch (err) {
      error = errorMessage(err);
    } finally {
      submitting = false;
    }
  }

  async function remove() {
    if (submitting || choosingIdentity) {
      return;
    }
    submitting = true;
    error = "";
    try {
      if (!await ConnectionsService.ConfirmDelete([initial.name])) return;
      await ondelete(draft.id);
      dialog.close();
    } catch (err) {
      error = errorMessage(err);
    } finally {
      submitting = false;
    }
  }

  async function chooseIdentityFile() {
    if (choosingIdentity || submitting) {
      return;
    }
    choosingIdentity = true;
    error = "";
    try {
      const path = await ConnectionsService.ChooseIdentityFile();
      if (path) {
        draft.identityFile = path;
      }
    } catch (err) {
      error = errorMessage(err);
    } finally {
      choosingIdentity = false;
    }
  }
</script>

<svelte:window bind:innerWidth={viewportWidth} bind:innerHeight={viewportHeight} />

<dialog
  bind:this={dialog}
  style={`--connection-dialog-width: ${dialogBounds.width}px; --connection-dialog-height: ${dialogBounds.height}px;`}
  onclose={onclose}
  oncancel={(event) => {
    if (submitting || choosingIdentity || picking) event.preventDefault();
    if (picking) closePicker();
  }}
  aria-labelledby="connection-heading"
>
  <form bind:this={form} onsubmit={submit} novalidate>
    <header>
      <SquareTerminal size={21} />
      <h2 id="connection-heading">{headings[mode]}{mode === "edit" ? " · " + initial.name : ""}</h2>
      <button class="close" type="button" aria-label="Close" onclick={dismiss} disabled={submitting || choosingIdentity}><X size={16} /></button>
    </header>

    <div class="tabs" role="tablist" aria-label="Connection settings">
      {#each tabs as label, index}
        <button type="button" role="tab" id={"tab-" + index} aria-selected={tab === label}
          aria-controls={"panel-" + index} tabindex={tab === label ? 0 : -1}
          aria-label={changed[label] ? label + ", unsaved changes" : label}
          title={changed[label] ? "Unsaved changes" : undefined}
          onclick={() => selectTab(label)} onkeydown={navigateTabs}>
          {label}{#if changed[label]}<span class="dot" aria-hidden="true"></span>{/if}
        </button>
      {/each}
    </div>

    <div role="tabpanel" id="panel-0" aria-labelledby="tab-0" hidden={tab !== "General"}>
      <label class="field" for="host">Host
        <!-- svelte-ignore a11y_autofocus -- focus the primary field when the modal opens -->
        <input id="host" class="technical" bind:value={draft.host} required readonly={submitting} autofocus={mode !== "bookmark"}
          placeholder="Hostname, SSH alias or user@host:port" spellcheck="false" autocomplete="off"
          aria-invalid={!!hostError} aria-describedby={hostError ? "host-error" : undefined}
          oninput={hostChanged} onchange={expandHost} onkeydown={saveOnEnter} />
        {#if hostError}<span id="host-error" role="alert">{hostError}</span>{/if}
      </label>
      <div class="row">
        <label class="field" for="user">Username
          <input id="user" class="technical" bind:value={draft.user} placeholder="SSH default" spellcheck="false"
            autocomplete="username" onkeydown={saveOnEnter} />
        </label>
        <label class="field" for="port">Port
          <input id="port" class="technical" bind:value={portText} inputmode="numeric" placeholder="Default"
            aria-invalid={!!portError} aria-describedby={portError ? "port-error" : undefined}
            oninput={() => portError = ""} onkeydown={saveOnEnter} />
          {#if portError}<span id="port-error" role="alert">{portError}</span>{/if}
        </label>
      </div>
      <div class="row divided">
        <label class="field" for="name">Name
          <!-- svelte-ignore a11y_autofocus -- bookmarking starts with the display name -->
          <input id="name" bind:value={draft.name} autofocus={mode === "bookmark"} onkeydown={saveOnEnter} />
        </label>
        <label class="field" for="folder">Folder
          <span class="folder">
            <Folder size={16} />
            <input id="folder" bind:value={draft.folder} list="folders" placeholder="Top level" onkeydown={saveOnEnter} />
          </span>
        </label>
        <datalist id="folders">
          {#each folders as folder}<option value={folder}></option>{/each}
        </datalist>
      </div>
    </div>

    <div role="tabpanel" id="panel-1" aria-labelledby="tab-1" hidden={tab !== "Jump host"} class="jump">
      {#if tab === "Jump host"}
        <JumpHostField bind:connection={draft} bind:method bind:picking {connections} {portText} disabled={submitting}
          error={jumpError} onback={closePicker} onrawkeydown={saveOnEnter} />
      {/if}
    </div>

    <div role="tabpanel" id="panel-2" aria-labelledby="tab-2" hidden={tab !== "Forwarding"}>
      <div class="segments" role="group" aria-label="Forwarding type">
        {#each tunnels as option}
          {const dirty = $derived(changedForwards.includes(option))}
          <button type="button" aria-pressed={tunnel.field === option.field} onclick={() => tunnel = option}
            aria-label={dirty ? option.label + ", unsaved changes" : option.label}
            title={dirty ? "Unsaved changes" : undefined}>
            {option.label}{#if dirty}<span class="dot" aria-hidden="true"></span>{/if}
          </button>
        {/each}
      </div>
      <div>
        <label class="field" for="tunnels">{tunnel.label} forwarding
          <textarea id="tunnels" class="technical" bind:value={forwards[tunnel.field]} rows="4" placeholder={tunnel.example}
            spellcheck="false" aria-describedby="forwarding-hint"></textarea>
        </label>
        <p id="forwarding-hint">One <code>{tunnel.flag}</code> target per line. Non-loopback addresses can expose ports to other machines.</p>
      </div>
      <label class="check divided"><input type="checkbox" bind:checked={draft.x11Forwarding} /> Forward X11</label>
    </div>

    <div role="tabpanel" id="panel-3" aria-labelledby="tab-3" hidden={tab !== "Session"}>
      <div>
        <label class="field" for="identity">SSH key file
          <span class="picker-field">
            <input id="identity" aria-describedby="identity-hint" class="technical" placeholder="Use OpenSSH defaults"
              bind:value={draft.identityFile} spellcheck="false" onkeydown={saveOnEnter} />
            <button type="button" onclick={chooseIdentityFile} disabled={choosingIdentity || submitting}>
              {choosingIdentity ? "Choosing…" : "Choose…"}
            </button>
          </span>
        </label>
        <p id="identity-hint">OpenSSH prompts for passwords and passphrases in the terminal.</p>
      </div>
      <div class="divided">
        <label class="check"><input type="checkbox" bind:checked={draft.agentForwarding} aria-describedby="agent-hint" /> Forward SSH agent</label>
        <p id="agent-hint">The remote host can use your local SSH agent while connected.</p>
      </div>
      <div class="divided">
        <label class="check"><input type="checkbox" bind:checked={draft.logOutput} aria-describedby="log-hint" /> Log terminal output automatically</label>
        <p id="log-hint">Logs can contain sensitive output, including echoed commands.</p>
      </div>
    </div>

    {#if error}<p class="error" role="alert">{error}</p>{/if}

    <footer>
      {#if mode === "edit"}<button type="button" class="danger" onclick={remove} disabled={submitting}>Delete…</button>{/if}
      <span class="spacer"></span>
      <button type="button" onclick={dismiss} disabled={submitting || choosingIdentity}>Cancel</button>
      {#if canConnectAfterSave}
        <button type="submit" data-connect="true" disabled={submitting || picking}>Save &amp; connect</button>
      {/if}
      <button type="submit" bind:this={saveButton} class="primary" disabled={submitting || picking}>Save</button>
    </footer>
  </form>
</dialog>

<style>
  dialog {
    --active-tab: var(--focus-ring);
    --configured: #80d6ba;
    width: min(606px, var(--connection-dialog-width));
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-dialog);
    background: var(--surface-overlay);
    color: var(--text-primary);
    font: var(--ui-font-body) var(--font-ui);
    box-shadow: var(--shadow-panel);
    overflow: hidden;
    container-type: inline-size;
  }
  :global([data-theme="classic"]) dialog { --active-tab: #9acbff; }
  /* WebKit and Chromium disagree on viewport units inside CSS zoom. */
  :global(html body) dialog[open] {
    max-width: var(--connection-dialog-width);
    max-height: var(--connection-dialog-height);
  }
  dialog::backdrop { background: var(--overlay-backdrop); }
  form {
    display: flex;
    flex-direction: column;
    height: min(456px, calc(var(--connection-dialog-height) - 2px));
  }
  header, .tabs, footer, .picker-field, .check, .close, .segments, .jump :global(.segments) {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  header { padding: 15px 20px 8px; color: var(--accent); }
  h2 {
    margin: 0;
    color: var(--text-primary);
    font-size: var(--ui-font-dialog-title);
    font-weight: 500;
    letter-spacing: -0.02em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button, .jump :global(button) {
    flex: none;
    padding: 7px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--text-primary);
    font: 500 var(--ui-font-tab) var(--font-ui);
    cursor: default;
  }
  button:hover:not(:disabled), .jump :global(button:hover) { background: var(--control-hover); }
  button:disabled { opacity: 0.55; }
  .close { margin-left: auto; border: 0; color: var(--text-muted); padding: 7px; }
  .tabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    padding: 0 20px;
    border-bottom: 1px solid var(--border);
    gap: 16px;
  }
  .tabs button {
    color: var(--text-secondary);
    padding: 11px 3px;
    border: 0;
    border-radius: 4px 4px 0 0;
  }
  .tabs button[aria-selected="true"] { color: var(--active-tab); box-shadow: inset 0 -2px var(--active-tab); font-weight: 600; }
  .dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    margin-left: 6px;
    vertical-align: middle;
    background: var(--configured);
  }
  [role="tabpanel"]:not([hidden]) {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 18px;
    overflow-y: auto;
    padding: 22px 20px;
    scrollbar-color: var(--border) transparent;
  }
  [role="tabpanel"].jump:not([hidden]) { gap: 16px; padding-block: 18px; }
  .segments, .jump :global(.segments) {
    align-self: flex-start;
    background: var(--input-surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    padding: 3px;
    gap: 2px;
    flex-wrap: wrap;
  }
  .segments button, .jump :global(.segments button) {
    font-size: var(--ui-font-small);
    border: 0;
    color: var(--text-secondary);
    padding: 6px 12px;
    border-radius: 5px;
  }
  .segments button[aria-pressed="true"], .jump :global(.segments button[aria-pressed="true"]) {
    color: var(--text-primary);
    background: color-mix(in srgb, var(--selection), var(--accent) 15%);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--border), var(--accent) 24%);
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 27%;
    gap: 16px;
    align-items: start;
  }
  .divided { border-top: 1px solid var(--border); padding-top: 18px; }
  .row.divided { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .field, .jump :global(.field) {
    display: grid;
    gap: 6px;
    min-width: 0;
    color: var(--text-primary);
    font-size: var(--ui-font-tab);
    font-weight: 500;
  }
  .folder { position: relative; }
  .folder :global(svg) { position: absolute; top: 10px; left: 10px; color: var(--text-muted); }
  .folder input:not([type="checkbox"]) { padding-left: 35px; }
  input:not([type="checkbox"]), textarea, .jump :global(input) {
    width: 100%;
    min-width: 0;
    min-height: 37px;
    padding: 7px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--input-surface);
    color: var(--text-primary);
    font: var(--ui-font-body) var(--font-ui);
    resize: vertical;
  }
  input.technical:not([type="checkbox"]), textarea.technical, .jump :global(input.technical) {
    font-family: ui-monospace, "SF Mono", Menlo, monospace;
  }
  input::placeholder { font-family: var(--font-ui); }
  input:not([type="checkbox"]):focus, textarea:focus, .jump :global(input:focus) {
    outline: none;
    border-color: var(--focus-ring);
    box-shadow: 0 0 0 2px var(--accent-subtle);
  }
  .field [role="alert"] { color: var(--status-error); font-size: var(--ui-font-small); overflow-wrap: anywhere; }
  .check input { width: 15px; height: 15px; margin: 0; accent-color: var(--accent); }
  [role="tabpanel"] p, .jump :global(p:not(.unavailable)) {
    color: var(--text-muted);
    font-size: var(--ui-font-small);
    margin: 6px 0 0;
    line-height: 1.5;
  }
  .check + p { margin-left: 23px; }
  .error {
    margin: 0;
    padding: 8px 20px;
    background: var(--status-error-surface);
    color: var(--status-error);
    font-size: var(--ui-font-small);
    overflow-wrap: anywhere;
    overflow-y: auto;
    max-height: 25%;
  }
  footer {
    flex: none;
    flex-wrap: wrap;
    justify-content: flex-end;
    margin: 0 20px;
    padding: 14px 0 16px;
    border-top: 1px solid var(--border);
  }
  .spacer { flex: 1; }
  .primary { min-width: 74px; background: var(--accent); border-color: var(--accent); color: var(--accent-foreground); }
  .primary:hover:not(:disabled) { background: var(--accent-hover); }
  .danger { border-color: transparent; color: var(--status-error); padding-left: 4px; }
  @container (max-width: 510px) {
    .tabs { grid-template-columns: repeat(4, auto); padding: 0 6px; gap: 4px; }
    .tabs button { padding: 7px 0; font-size: var(--ui-font-small); }
    footer { margin: 0 10px; gap: 5px; }
    footer button { padding: 7px; }
    .segments button, .jump :global(.segments button) { padding-inline: 7px; }
  }
  @container (max-width: 380px) {
    .row, .row.divided { grid-template-columns: 1fr; }
    [role="tabpanel"]:not([hidden]) { padding: 14px; gap: 12px; }
    .dot { margin-left: 4px; width: 5px; height: 5px; }
  }
  @container (max-width: 330px) {
    .tabs { grid-template-columns: repeat(2, 1fr); }
  }
</style>
