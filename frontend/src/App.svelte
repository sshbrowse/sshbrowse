<script lang="ts">
  import { onMount } from "svelte";
  import Bookmark from "@lucide/svelte/icons/bookmark";
  import Check from "@lucide/svelte/icons/check";
  import LayoutGrid from "@lucide/svelte/icons/layout-grid";
  import PanelLeft from "@lucide/svelte/icons/panel-left";
  import Radio from "@lucide/svelte/icons/radio";
  import Ungroup from "@lucide/svelte/icons/ungroup";
  import X from "@lucide/svelte/icons/x";
  import { Browser, Clipboard, Events, System, Window as WailsWindow } from "@wailsio/runtime";
  import * as Sessions from "../bindings/sshbrowse/internal/app/sessions";
  import * as Workspaces from "../bindings/sshbrowse/internal/app/workspaces";
  import type { LoggingSettings } from "../bindings/sshbrowse/internal/app/models";
  import type { Connection } from "../bindings/sshbrowse/internal/profile/models";
  import Sidebar from "./lib/Sidebar.svelte";
  import TabBar from "./lib/TabBar.svelte";
  import DesktopHeader from "./lib/DesktopHeader.svelte";
  import MoveDialog from "./lib/MoveDialog.svelte";
  import FolderDialog from "./lib/FolderDialog.svelte";
  import BroadcastBar from "./lib/BroadcastBar.svelte";
  import ConnectionForm from "./lib/ConnectionForm.svelte";
  import QuickOpen from "./lib/QuickOpen.svelte";
  import SSHConfigImport from "./lib/SSHConfigImport.svelte";
  import CloseConfirmDialog from "./lib/CloseConfirmDialog.svelte";
  import ClosingSessions from "./lib/ClosingSessions.svelte";
  import SettingsPage from "./lib/SettingsPage.svelte";
  import UpdateNotice from "./lib/UpdateNotice.svelte";
  import WorkspaceDialog from "./lib/WorkspaceDialog.svelte";
  import { appendWorkspace, captureWorkspace, workspaceAvailability, type SavedLayout, type SavedWorkspace } from "./lib/savedWorkspaces";
  import { canCheckForUpdates, githubReleaseURL, type UpdateCheckResult, type UpdateRelease } from "./lib/updates";
  import { applyCustomTheme, customThemeProperties, defaultCustomPalette, type CustomPalette } from "./lib/customPalette";
  import type { TerminalColors, TerminalFontName, ThemeName } from "./lib/appearance";
  import {
    currentPlatform,
    pageApplicationShortcutFor,
    shortcutLabel,
    terminalFontCommandFor,
    terminalSearchShortcutFor,
    terminalFontEvent,
    type ApplicationShortcut,
    type TerminalFontCommand,
    type TerminalFontEventDetail,
    tabCommandFor,
  } from "./lib/shortcuts";
  import {
    maximumTabs,
    maximumWorkspaceSessions,
    sessionDisplayLabel,
    sessionDisplayLabels,
    sessionIds,
    sessionStatusLabel,
    type Session,
    type SessionCommand,
    type Tab,
  } from "./lib/tabs";
  import {
    aboutMenuEvent,
    checkForUpdatesMenuEvent,
    editMenuEvent,
    findTerminalMenuEvent,
    terminalSearchMenuEvent,
    startRecordingMenuEvent,
    stopRecordingMenuEvent,
    cloneSessionMenuEvent,
    detachSessionMenuEvent,
    closeSessionMenuEvent,
    recordingAvailabilityEvent,
    recordingRequestEvent,
    type RecordingRequest,
    isEditMenuAction,
    updateDownloadRequestEvent,
    updateInfoEvent,
    updateInfoRequestEvent,
    updateRestartRequestEvent,
    startupUpdateCheckEvent,
    updateCheckResultEvent,
    updateCheckStartedEvent,
    type UpdateInfo,
    type EditMenuAction,
  } from "./lib/menuEvents";
  import { broadcastRecipients, createBroadcastSender, placeNewSession, type BroadcastSnapshot } from "./lib/routing";
  import {
    createLiveBroadcastWriter,
    defaultLiveBroadcastWriteTimeoutMs,
    maximumLiveBroadcastQueuedBytes,
    liveBroadcastLayoutInvalidationReason,
    liveBroadcastPasteError,
    liveBroadcastPasteGenerationError,
    liveBroadcastSnapshotInvalidationReason,
    liveBroadcastStartError,
    type LiveBroadcastPasteState,
    type LiveBroadcastState,
    type LiveBroadcastWriter,
  } from "./lib/liveBroadcast";
  import { isTerminalTargetCurrent, utf8ByteLength, type TerminalInputEvent } from "./lib/terminalInput";
  import { createTerminalWriter } from "./lib/terminalWriter";
  import { sendPacedPaste, writePasteWithTimeout, type PacedPasteProgress } from "./lib/terminalPaste";
  import {
    connections,
    folders,
    loadConnections,
    saveConnection,
    deleteConnection,
    deleteConnections,
    moveConnections,
    reorderConnections,
    createFolder,
    renameFolder,
    deleteFolder,
    emptyConnection,
    folderNames,
    type ConnectionFormMode,
  } from "./lib/connections.svelte";
  import { folderBaseName, joinFolderPath, type FolderAction } from "./lib/folderTree";
  import { scanSSHConfig, type SSHConfigScan } from "./lib/sshconfig";
  import { tileGrid } from "./lib/tileLayout";
  import { errorMessage } from "./lib/errors";
  import { sessionContextMenu, sessionForContextMenu } from "./lib/sessionMenu";
  import {
    appendSessionCloseError,
    recordingTargetForMenu,
    type SessionRecordingControl,
    createRequestGeneration,
    dismissSessionCloseError,
    runLatestRequest,
    type SessionCloseErrorNotice,
  } from "./lib/sessionLogging";
  import {
    loadBroadcastMode,
    loadPreferences,
    loadSFTPOverride,
    normalizeTerminalScrollback,
    normalizeTerminalPasteDelay,
    terminalScrollbackDefault,
    preferenceKeys,
    savePreference,
    interfaceScaleDefault,
    interfaceScaleMaximum,
    interfaceScaleMinimum,
    interfaceScaleStep,
    sidebarDefaultWidth,
    sidebarMinimumWidth,
    type BroadcastMode,
    type PreferenceKey,
    type UiSize,
  } from "./lib/storage";
  import {
    closeSession as closeSessionState,
    closeTab as closeTabState,
    closeTarget as closeTargetState,
    closeConfirmationFor,
    detachSession as detachSessionState,
    focusedSessionId,
    sessionsForCloseTarget as sessionsForCloseTargetState,
    selectSession as selectSessionState,
    selectTabAt,
    stepTab,
    tileTab as tileTabState,
    type CloseTarget,
    type CloseConfirmationRequest,
    type WorkspaceState,
  } from "./lib/workspace";

  type AppSession = Session & { autofocus: boolean; loggingControl?: SessionRecordingControl };
  type TerminalPaneComponent = typeof import("./lib/TerminalPane.svelte")["default"];

  const manualUpdateCheckMinimumDurationMs = 1000;

  let sessions = $state<AppSession[]>([]);
  let closing = $state(false);
  let tabs = $state<Tab[]>([]);
  let activeId = $state<number | null>(null);
  let nextTabId = 1;
  let nextSessionId = 1;
  let savedWorkspaces = $state<SavedWorkspace[]>([]);
  let workspacesReady = $state(false);
  let workspaceDialogOpen = $state(false);
  let workspaceDialog = $state<{ dismiss: () => void }>();
  let workspaceError = $state("");
  const currentLayout = $derived(captureWorkspace({ tabs, sessions, activeId }));
  let activeTab = $derived(tabs.find((tab) => tab.id === activeId) ?? null);
  let activeWorkspace = $derived(activeTab?.kind === "workspace" ? activeTab : null);
  let activeTileGrid = $derived(activeWorkspace ? tileGrid(activeWorkspace.sessionIds.length) : null);
  let displayLabels = $derived(sessionDisplayLabels(sessions));
  const currentBroadcastRecipients = $derived(broadcastRecipients(sessions, activeTab, displayLabels));
  let recordingSession = $derived(sessions.find((session) => session.id === focusedSessionId(tabs, activeId)));
  let recordingCanStart = $derived(!modalDialogOpen() && recordingSession?.loggingControl?.canStart === true);
  let recordingCanStop = $derived(!modalDialogOpen() && recordingSession?.loggingControl?.canStop === true);

  function sessionIsRecording(sessionId: number): boolean {
    return sessions.some((session) => session.id === sessionId && session.loggingControl?.active);
  }

  function sessionMenu(sessionId: number, tiled = false): { name: string; target: string } | null {
    if (modalDialogOpen()) return null;
    const session = sessions.find((session) => session.id === sessionId);
    return session ? sessionContextMenu(session, tiled) : null;
  }

  function handleSessionMenuAction(menuData: unknown, action: "clone" | "detach" | "close") {
    if (modalDialogOpen()) return;
    const session = sessionForContextMenu(sessions, menuData);
    if (!session) return;
    switch (action) {
      case "clone":
        if (session.status === "live") openSession(session.connection, session.command, true, false);
        break;
      case "detach":
        detachSession(session.id);
        break;
      case "close":
        requestClose({ kind: "session", id: session.id });
        break;
    }
  }

  function requestRecording(start: boolean, menuData?: unknown) {
    if (modalDialogOpen()) return;
    const target = recordingTargetForMenu(sessions, focusedSessionId(tabs, activeId), menuData, start);
    if (target !== null) {
      window.dispatchEvent(new CustomEvent<RecordingRequest>(recordingRequestEvent, { detail: { target, start } }));
    }
  }

  $effect(() => {
    if (currentPlatform() === "mac") {
      Events.Emit(recordingAvailabilityEvent, { canStart: recordingCanStart, canStop: recordingCanStop })
        .catch((error) => console.error("Could not update recording menu", error));
    }
  });

  // At most one modal dialog at a time. The menu handlers below enforce that.
  let editing = $state<{ connection: Connection; mode: ConnectionFormMode } | null>(null);
  let moving = $state<Connection[] | null>(null);
  let folderAction = $state<FolderAction | null>(null);
  let picking = $state(false);
  let importing = $state<{ scan: SSHConfigScan; firstRun: boolean; initialError?: string } | null>(null);
  let connectionDialog = $state<{ dismiss: () => void }>();
  let moveDialog = $state<{ dismiss: () => void }>();
  let folderDialog = $state<{ dismiss: () => void }>();
  let quickOpenDialog = $state<{ dismiss: () => void }>();
  let importDialog = $state<{ dismiss: () => void }>();
  let closeConfirmationDialog = $state<{ dismiss: () => void }>();
  let closeConfirmation = $state<CloseConfirmationRequest | null>(null);
  let settingsOpen = $state(false);
  let backupBusy = $state(false);
  let preferenceRevision = $state(0);
  let loggingSettings = $state<LoggingSettings>({ directory: "" });
  let loggingSettingsLoading = $state(false);
  let loggingSettingsReady = $state(false);
  let loggingSettingsBusy = $state(false);
  let loggingSettingsStatus = $state("");
  let loggingSettingsError = $state("");
  const loggingSettingsRequests = createRequestGeneration();
  let loggingSettingsSaveInFlight: Promise<void> | null = null;
  let sessionCloseErrors = $state<SessionCloseErrorNotice[]>([]);
  let nextSessionCloseErrorId = 1;
  let scanningImport = $state(false);
  let copiedConnection = $state<Connection | null>(null);
  // When the form was opened to bookmark an unsaved session, that session adopts the result.
  let bookmarkingSessionId: number | null = null;
  let sidebarVisible = $state(true);
  let sidebarWidth = $state(sidebarDefaultWidth);
  let sidebarCompact = $state(true);
  let tilingMode = $state(false);
  let rightClickToPaste = $state(false);
  let copyOnSelection = $state(true);
  let themeName = $state<ThemeName>("classic");
  let customPalette = $state<CustomPalette>({ ...defaultCustomPalette });
  let terminalColors = $state<TerminalColors>("follow");
  let uiSize = $state<UiSize>("standard");
  let terminalFontSize = $state(14);
  let terminalFontName = $state<TerminalFontName>("system");
  let terminalScrollbackLines = $state(terminalScrollbackDefault);
  let terminalSearchRequest = $state(0);
  let terminalSearchSessionId = $state<number | null>(null);
  let broadcastBarOpen = $state(false);
  let broadcastMode = $state<BroadcastMode>("command");
  let broadcastBar = $state<{ dismissConfirmation: () => void } | null>(null);
  let broadcastSending = $state(false);
  let broadcastConfirming = $state(false);
  let terminalPasteConfirmingSessionId = $state<number | null>(null);
  let terminalPasteConfirmationDismiss: (() => void) | null = null;
  let terminalPasteWarningsDisabled = $state(false);
  let terminalPasteDelayMs = $state(0);
  let terminalSendLinesEnabled = $state(false);
  let sftpExecutable = $state("");
  let sftpOverrideEnabled = $state(false);
  let sftpHomebrewHint = $state("");
  const sftpExecutableRequests = createRequestGeneration();
  let interfaceScale = $state(interfaceScaleDefault);
  // Menus can take focus before invoking zoom, so remember the last content area.
  let zoomTarget: "terminal" | "sidebar" = "terminal";
  let liveBroadcast = $state<LiveBroadcastState | null>(null);
  let liveBroadcastGeneration = $state(0);
  let liveBroadcastError = $state("");
  let liveBroadcastWriter: LiveBroadcastWriter | null = null;
  const terminalWriter = createTerminalWriter(Sessions.Write, (error) => {
    operationError = `Terminal input failed: ${errorMessage(error)}`;
  });
  const broadcastSender = createBroadcastSender(terminalWriter.write);

  interface ActivePaste {
    controller: AbortController;
    broadcastWriter: LiveBroadcastWriter | null;
    deferredBytes: number;
    pendingWrite?: Promise<void>;
    retire: () => void;
    finished: Promise<void>;
  }
  const activePastes = new Map<number, ActivePaste>();
  let terminalFocusRequest = $state(0);
  let terminalPaneComponent = $state<TerminalPaneComponent | null>(null);
  let terminalPaneLoadError = $state("");
  let terminalPaneLoadStarted = $state(false);
  let sidebarToggleButton = $state<HTMLButtonElement>();
  let operationError = $state("");
  let updateInfo = $state<UpdateInfo | null>(null);
  let updateStatus = $state("");
  let updateError = $state(false);
  let updateBusy = $state(false);
  let updateCheckStartedAt = 0;
  let updateCheckResultTimer: ReturnType<typeof setTimeout> | null = null;
  let updateAvailable = $state(false);
  let updateReady = $state(false);
  let checkUpdatesOnStartup = $state(true);
  let updateReleaseURL = $state("");
  let updatePrompt = $state<UpdateRelease | null>(null);
  let startupCheckScheduled = false;
  let startupPromptWanted = true;
  let dialogReturnFocus: HTMLElement | null = null;
  const shortcutPlatform = currentPlatform();
  const macWindowChrome = shortcutPlatform === "mac";
  const linuxWindowChrome = shortcutPlatform === "linux";
  const desktopMenu = shortcutPlatform !== "mac";
  const newTabShortcut = shortcutLabel("⌘T", "Ctrl+Shift+N", shortcutPlatform);
  const newConnectionShortcut = shortcutLabel("⌘N", "Ctrl+Alt+N", shortcutPlatform);
  const newLocalShortcut = shortcutLabel("⌘⇧T", "Ctrl+Shift+T", shortcutPlatform);
  const newSFTPShortcut = shortcutLabel("⌘⇧P", "Ctrl+Shift+P", shortcutPlatform);
  const closeTabShortcut = shortcutLabel("⌘W", "Ctrl+Shift+W", shortcutPlatform);
  const findTerminalShortcut = shortcutLabel("⌘F", "Ctrl+Shift+F", shortcutPlatform);
  const sidebarShortcut = shortcutLabel("⌘B", "Ctrl+Shift+B", shortcutPlatform);
  const fontShortcuts = {
    increase: shortcutLabel("⌘+", "Ctrl++", shortcutPlatform),
    decrease: shortcutLabel("⌘-", "Ctrl+-", shortcutPlatform),
    reset: shortcutLabel("⌘0", "Ctrl+0", shortcutPlatform),
  };
  const minimiseShortcut = shortcutLabel("⌘M", "Ctrl+Alt+M", shortcutPlatform);
  const quitShortcut = shortcutLabel("⌘Q", "Ctrl+Alt+Q", shortcutPlatform);

  function loadTerminalPane() {
    if (terminalPaneComponent !== null || terminalPaneLoadStarted) {
      return;
    }
    terminalPaneLoadStarted = true;
    terminalPaneLoadError = "";
    import("./lib/TerminalPane.svelte")
      .then(({ default: component }) => {
        terminalPaneComponent = component;
      })
      .catch((error) => {
        console.error("Could not load the terminal pane", error);
        terminalPaneLoadError = "Could not load the terminal. Try again to reopen this session.";
      });
  }

  function retryTerminalPaneLoad() {
    terminalPaneLoadStarted = false;
    loadTerminalPane();
  }

  $effect(() => {
    if (sessions.length === 0) {
      terminalPaneLoadStarted = false;
      terminalPaneLoadError = "";
      return;
    }
    loadTerminalPane();
  });

  function rememberDialogFocus(activeElement = document.activeElement) {
    dialogReturnFocus = activeElement instanceof HTMLElement && activeElement !== document.body && activeElement !== document.documentElement
      ? activeElement
      : null;
  }

  function closeDialog() {
    const returnFocus = dialogReturnFocus;
    dialogReturnFocus = null;
    requestAnimationFrame(() => {
      if (returnFocus?.isConnected) {
        returnFocus.focus();
      } else if (activeId !== null) {
        const selectedSessionId = focusedSessionId(tabs, activeId);
        const selectedSession = sessions.find((session) => session.id === selectedSessionId);
        if (!selectedSession || selectedSession.unavailable || terminalPaneComponent === null) {
          document.querySelector<HTMLElement>(`[data-tab-id="${activeId}"]`)?.focus();
        } else {
          terminalFocusRequest++;
        }
      } else {
        document.querySelector<HTMLElement>(".empty-action.primary")?.focus();
      }
    });
  }

  function modalDialogOpen(): boolean {
    return closing || workspaceDialogOpen || editing !== null || moving !== null || folderAction !== null || picking || importing !== null || closeConfirmation !== null || settingsOpen || broadcastConfirming || terminalPasteConfirmingSessionId !== null;
  }

  async function loadWorkspaces() {
    const loaded = await Workspaces.Load();
    // The store validates kinds, positions, and arrays before returning layouts.
    savedWorkspaces = (loaded.workspaces ?? []) as SavedWorkspace[];
    workspaceError = loaded.warning;
    workspacesReady = true;
  }

  function openWorkspaces() {
    if (modalDialogOpen() || scanningImport || broadcastSending || !workspacesReady) return;
    closeBroadcastBar(false);
    rememberDialogFocus();
    workspaceDialogOpen = true;
  }

  async function saveWorkspace(name: string) {
    await Workspaces.Save(name, currentLayout);
    await loadWorkspaces();
  }

  async function renameWorkspace(id: string, name: string) {
    await Workspaces.Rename(id, name);
    await loadWorkspaces();
  }

  async function deleteWorkspace(id: string) {
    await Workspaces.Delete(id);
    await loadWorkspaces();
  }

  async function openSavedWorkspace(layout: SavedLayout) {
    // Refresh immediately before starting sessions, so edits and deletions apply.
    const confirmedAvailability = workspaceAvailability(layout, connections.list);
    if (layout.tabs.some((tab) => tab.panes.some((pane) => pane.kind === "ssh" || pane.kind === "sftp"))) {
      await loadConnections();
    }
    if (confirmedAvailability !== workspaceAvailability(layout, connections.list)) {
      throw new Error("Available connections changed. Review the updated session counts and confirm again.");
    }
    const next = appendWorkspace(workspaceState(), layout, $state.snapshot(connections.list), nextTabId, nextSessionId);
    applyWorkspaceState(next);
    nextTabId = next.nextTabId;
    nextSessionId = next.nextSessionId;
    terminalFocusRequest++;
  }

  function stopLiveBroadcast(reason?: string) {
    if (liveBroadcast !== null) {
      liveBroadcastGeneration++;
    }
    const writer = liveBroadcastWriter;
    liveBroadcastWriter = null;
    liveBroadcast = null;
    liveBroadcastError = reason ?? "";
    writer?.stop(reason);
    if (writer !== null) {
      for (const paste of activePastes.values()) {
        if (paste.broadcastWriter === writer) paste.controller.abort();
      }
    }
  }

  function broadcastInputError(snapshot: readonly BroadcastSnapshot[]): string | null {
    if (snapshot.some((target) => activePastes.has(target.processInstanceId))) {
      return "Cancel the paste or wait for it to finish.";
    }
    if (snapshot.some((target) => terminalWriter.isBusy(target.processInstanceId))) {
      return "Wait for pending terminal input to finish.";
    }
    return null;
  }

  function startLiveBroadcast(): string | null {
    liveBroadcastError = "";
    const snapshot = currentBroadcastRecipients;
    const focusedId = focusedSessionId(tabs, activeId);
    const setupError = liveBroadcastStartError(snapshot, focusedId);
    if (setupError !== null) {
      return setupError;
    }

    const inputError = broadcastInputError(snapshot);
    if (inputError !== null) return inputError;

    const capturedSnapshot = snapshot.map((target) => ({ ...target }));
    liveBroadcastGeneration++;
    let writer: LiveBroadcastWriter;
    writer = createLiveBroadcastWriter(capturedSnapshot, terminalWriter.write, (reason) => {
      if (liveBroadcastWriter === writer) {
        stopLiveBroadcast(reason);
      }
    });
    liveBroadcast = { snapshot: capturedSnapshot };
    liveBroadcastWriter = writer;
    liveBroadcastError = "";
    broadcastBarOpen = true;
    terminalFocusRequest++;
    return null;
  }

  function validateTerminalPaste(
    sessionId: number,
    processInstanceId: number | null,
    capturedGeneration: number,
    recipientCount: number | null,
  ): string | null {
    const generationError = liveBroadcastPasteGenerationError(capturedGeneration, liveBroadcastGeneration);
    if (generationError !== null) {
      return generationError;
    }
    if (modalDialogOpen()) {
      return "Close the open dialog before pasting into a terminal.";
    }
    if (recipientCount === null) {
      return null;
    }
    return liveBroadcastPasteError(
      liveBroadcast?.snapshot ?? null,
      sessions,
      focusedSessionId(tabs, activeId),
      sessionId,
      processInstanceId,
      recipientCount,
    );
  }

  function getLiveBroadcastPasteState(): LiveBroadcastPasteState {
    // Read parent state directly so an async paste does not depend on pane prop updates.
    return {
      generation: liveBroadcastGeneration,
      recipientCount: liveBroadcast?.snapshot.length ?? null,
    };
  }

  function handleTerminalFocusOut(sessionId: number) {
    if (liveBroadcast === null || terminalPasteConfirmingSessionId === sessionId) {
      return;
    }

    // Let tab and tile selection finish moving focus to the newly selected pane
    // before deciding whether focus left the broadcast snapshot.
    requestAnimationFrame(() => {
      const snapshot = liveBroadcast?.snapshot;
      if (snapshot === undefined) {
        return;
      }
      const activeElement = document.activeElement;
      const activePane = activeElement instanceof Element
        ? activeElement.closest<HTMLElement>("[data-terminal-session-id]")
        : null;
      const candidateSessionId = activePane === null ? null : Number(activePane.dataset.terminalSessionId);
      const nextSessionId = candidateSessionId !== null && Number.isSafeInteger(candidateSessionId)
        ? candidateSessionId
        : null;
      const invalidationReason = liveBroadcastSnapshotInvalidationReason(
        snapshot,
        sessions,
        nextSessionId,
      );
      if (invalidationReason !== null) {
        stopLiveBroadcast(invalidationReason);
      }
    });
  }

  function handleWindowBlur() {
    if (liveBroadcast !== null) {
      stopLiveBroadcast("Live broadcast stopped because the application lost focus.");
    }
  }

  function handleWindowActivationClick(event: Event) {
    if (!activeWorkspace || modalDialogOpen()) {
      return;
    }
    const { x, y } = (event as CustomEvent<{ x: number; y: number }>).detail;
    const target = document.elementFromPoint(x * window.innerWidth, y * window.innerHeight);
    const frame = target?.closest("[data-terminal-activation-target]")?.closest(".session-frame.tiled");
    frame?.querySelector(".term")?.dispatchEvent(new Event("sshbrowse:focus-terminal"));
  }

  function sendBroadcastCommand(recipients: readonly BroadcastSnapshot[], command: string) {
    const inputError = broadcastInputError(recipients);
    if (inputError !== null) throw new Error(inputError);
    const release = terminalWriter.reserveAll(recipients.map((target) => target.processInstanceId));
    return broadcastSender.send(recipients, command).finally(release);
  }

  async function pasteTerminalLines(
    processInstanceId: number,
    text: string,
    delayMs: number,
    controller: AbortController,
    progress: (value: PacedPasteProgress) => void,
  ): Promise<void> {
    const writer = liveBroadcastWriter;
    const recipients = liveBroadcast?.snapshot.map((target) => target.processInstanceId) ?? [processInstanceId];
    if (recipients.some((id) => activePastes.has(id))) {
      throw new Error("A paste is already running in a target terminal.");
    }
    if (broadcastSender.isBusy()) {
      throw new Error("Wait for the broadcast to finish.");
    }

    const targets = recipients.map((id) => {
      const { promise: retired, resolve: retire } = Promise.withResolvers<void>();
      const paste: ActivePaste = {
        controller, broadcastWriter: writer, deferredBytes: 0, retire, finished: Promise.resolve(),
      };
      activePastes.set(id, paste);
      return { id, paste, retired };
    });

    const sending = sendPacedPaste(
      text, delayMs, controller.signal,
      async (line) => {
        const trackWrite = (id: number, pending: Promise<void>) => {
          const paste = activePastes.get(id);
          if (paste === undefined) return;
          paste.pendingWrite = pending;
        };
        if (writer !== null) {
          return writer.writePasteLine(line, controller.signal, trackWrite);
        }
        // Replies can arrive during a paste or its delay. Give them one shared deadline.
        const deadline = Date.now() + defaultLiveBroadcastWriteTimeoutMs;
        let previous;
        while ((previous = terminalWriter.pendingWrite(processInstanceId))) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) throw new Error("Timed out waiting for terminal replies.");
          await writePasteWithTimeout(previous, remaining, controller.signal);
          if (controller.signal.aborted) return false;
        }
        const pending = terminalWriter.write(processInstanceId, line);
        trackWrite(processInstanceId, pending);
        await writePasteWithTimeout(pending, defaultLiveBroadcastWriteTimeoutMs);
        return true;
      },
      progress,
    );
    for (const { id, paste, retired } of targets) {
      // A frontend timeout cannot cancel an issued PTY write.
      const finish = () => Promise.race([retired, paste.pendingWrite?.catch(() => {})]);
      paste.finished = sending.then(finish, finish).finally(() => {
        if (activePastes.get(id) === paste) activePastes.delete(id);
      });
    }
    await sending;
  }

  function updateTerminalProcess(session: AppSession, processInstanceId: number | null) {
    const previous = session.processInstanceId;
    if (previous !== null && previous !== processInstanceId) {
      terminalWriter.retire(previous);
      const paste = activePastes.get(previous);
      paste?.controller.abort();
      paste?.retire();
      activePastes.delete(previous);
    }
    session.processInstanceId = processInstanceId;
  }

  function routeTerminalInput(event: TerminalInputEvent) {
    const session = sessions.find((candidate) => candidate.id === event.sessionId);
    if (
      session === undefined ||
      session.status !== "live" ||
      !isTerminalTargetCurrent(event, session.id, session.processInstanceId)
    ) {
      return;
    }
    const broadcastPastes = event.mirrorToBroadcast && liveBroadcastWriter !== null
      ? [...activePastes.values()].filter((paste) => paste.broadcastWriter === liveBroadcastWriter)
      : [];
    const paste = activePastes.get(event.processInstanceId) ?? broadcastPastes[0];
    if (paste !== undefined && event.mirrorToBroadcast) {
      if (event.input !== "\x03" && event.input !== "\x1b[99;5u") return; // Legacy and Kitty Ctrl+C.
      paste.controller.abort();
      // Send Ctrl+C after the pending paste writes.
      const bytes = utf8ByteLength(event.input);
      if (paste.deferredBytes + bytes <= maximumLiveBroadcastQueuedBytes) {
        paste.deferredBytes += bytes;
        const generation = liveBroadcastGeneration;
        const forward = () => {
          if (generation === liveBroadcastGeneration) routeTerminalInput(event);
        };
        // Mirrored input must wait for every recipient whose writes are still pending.
        const finished = broadcastPastes.length === 0
          ? paste.finished
          : Promise.allSettled(broadcastPastes.map((target) => target.finished));
        void finished.then(forward, forward);
      } else {
        operationError = "Terminal input buffer full. Some input was dropped.";
      }
      return;
    }
    const target = liveBroadcast?.snapshot.find(
      (candidate) => candidate.logicalSessionId === event.sessionId && candidate.processInstanceId === event.processInstanceId,
    );
    if (liveBroadcast !== null && (event.mirrorToBroadcast || target !== undefined)) {
      const invalidationReason = liveBroadcastSnapshotInvalidationReason(
        liveBroadcast.snapshot,
        sessions,
        focusedSessionId(tabs, activeId),
      );
      if (invalidationReason !== null) {
        stopLiveBroadcast(invalidationReason);
        return;
      }
      if (target === undefined || liveBroadcastWriter === null) {
        stopLiveBroadcast("Live broadcast stopped: the focused terminal changed.");
        return;
      }
      if (event.mirrorToBroadcast) {
        liveBroadcastWriter.enqueue(event.input);
      } else {
        liveBroadcastWriter.enqueueTo(event.processInstanceId, event.input);
      }
      return;
    }
    terminalWriter.enqueue(event.processInstanceId, event.input);
  }

  $effect(() => {
    document.documentElement.style.setProperty("--interface-scale", String(interfaceScale));
  });

  $effect(() => {
    if (liveBroadcast === null) {
      return;
    }
    const unsafeModalOpen = editing !== null || moving !== null || folderAction !== null || picking || importing !== null || scanningImport || closeConfirmation !== null || settingsOpen || broadcastConfirming;
    const reason = unsafeModalOpen
      ? "Live broadcast stopped because another action opened."
      : liveBroadcastSnapshotInvalidationReason(liveBroadcast.snapshot, sessions, focusedSessionId(tabs, activeId));
    if (reason !== null) {
      stopLiveBroadcast(reason);
    } else if (currentBroadcastRecipients.length !== liveBroadcast.snapshot.length) {
      stopLiveBroadcast("Live input stopped because the live terminals in this tab changed.");
    }
  });

  function persistPreference(key: PreferenceKey, value: string) {
    savePreference(localStorage, key, value);
  }

  function setThemeName(nextTheme: ThemeName) {
    themeName = nextTheme;
    document.documentElement.dataset.theme = nextTheme;
    persistPreference(preferenceKeys.themeName, nextTheme);
    applyCustomTheme(document.documentElement, customPalette, nextTheme === "custom", terminalColors === "neutral");
    updateWindowsChrome(nextTheme);
  }

  function setTerminalColors(nextColors: TerminalColors) {
    terminalColors = nextColors;
    document.documentElement.dataset.terminalColors = nextColors;
    persistPreference(preferenceKeys.terminalColors, nextColors);
    applyCustomTheme(document.documentElement, customPalette, themeName === "custom", nextColors === "neutral");
  }

  function setCustomPalette(palette: CustomPalette) {
    customPalette = palette;
    persistPreference(preferenceKeys.customPalette, JSON.stringify(palette));
    applyCustomTheme(document.documentElement, palette, themeName === "custom", terminalColors === "neutral");
    updateWindowsChrome(themeName);
  }

  function updateWindowsChrome(appearance: ThemeName) {
    if (shortcutPlatform === "windows") {
      const roles = customThemeProperties(customPalette);
      const payload = appearance === "custom" ? {
        background: roles.chrome, text: roles["chrome-foreground"],
        inactiveText: roles["text-muted"], border: roles["chrome-border"],
      } : appearance;
      Events.Emit("window:appearanceTheme", payload).catch((error) =>
        console.error("Could not update the Windows title bar", error),
      );
    }
  }

  function setUiSize(nextSize: UiSize) {
    uiSize = nextSize;
    document.documentElement.dataset.uiSize = nextSize;
    persistPreference(preferenceKeys.uiSize, nextSize);
  }

  function setTerminalFontSize(nextSize: number) {
    terminalFontSize = Math.max(8, Math.min(32, nextSize));
    persistPreference(preferenceKeys.terminalFontSize, String(terminalFontSize));
  }

  function setTerminalFontName(nextFont: TerminalFontName) {
    terminalFontName = nextFont;
    persistPreference(preferenceKeys.terminalFontName, nextFont);
  }

  function setTerminalScrollbackLines(nextLines: number) {
    terminalScrollbackLines = normalizeTerminalScrollback(nextLines);
    persistPreference(preferenceKeys.terminalScrollbackLines, String(terminalScrollbackLines));
  }

  function findInTerminal(sessionId = focusedSessionId(tabs, activeId)) {
    if (modalDialogOpen() || sessionId === null || !sessions.some((session) => session.id === sessionId)) {
      return;
    }
    selectSession(sessionId);
    terminalSearchSessionId = sessionId;
    terminalSearchRequest++;
  }

  function openSettings() {
    if (modalDialogOpen() || scanningImport || broadcastSending) {
      return;
    }
    updatePrompt = null;
    // A completed check failure should not look like a new check when Settings reopens.
    if (!settingsOpen && !updateBusy && updateError && !updateReady) {
      updateStatus = "";
      updateError = false;
    }
    closeBroadcastBar(false);
    rememberDialogFocus();
    void loadLoggingSettings();
    settingsOpen = true;
  }

  async function loadLoggingSettings() {
    const requestId = loggingSettingsRequests.next();
    loggingSettingsLoading = true;
    loggingSettingsReady = false;
    loggingSettingsError = "";
    loggingSettingsStatus = "";

    // A reopened Settings page should read after any save already in progress,
    // so an early load cannot replace values that the save commits later.
    if (loggingSettingsSaveInFlight !== null) {
      loggingSettingsBusy = true;
      await loggingSettingsSaveInFlight;
      if (!loggingSettingsRequests.isCurrent(requestId)) {
        return;
      }
      loggingSettingsBusy = false;
    }

    await runLatestRequest(
      loggingSettingsRequests,
      requestId,
      () => Sessions.GetLoggingSettings(),
      {
        onSuccess: (settings) => {
          loggingSettings = settings;
          loggingSettingsReady = true;
        },
        onError: (error) => {
          loggingSettingsError = `Could not load logging settings: ${errorMessage(error)}`;
        },
        onFinally: () => {
          loggingSettingsLoading = false;
        },
      },
    );
  }

  async function chooseLoggingDirectory() {
    if (loggingSettingsLoading || !loggingSettingsReady || loggingSettingsBusy) {
      return;
    }
    const requestId = loggingSettingsRequests.next();
    loggingSettingsBusy = true;
    loggingSettingsLoading = false;
    loggingSettingsError = "";
    loggingSettingsStatus = "";
    const saveRequest = runLatestRequest(
      loggingSettingsRequests,
      requestId,
      async () => {
        const directory = await Sessions.ChooseLoggingDirectory();
        return directory ? Sessions.SaveLoggingSettings({ directory }) : null;
      },
      {
        onSuccess: (settings) => {
          if (settings !== null) {
            loggingSettings = settings;
            loggingSettingsStatus = "Log folder saved.";
          }
        },
        onError: (error) => {
          loggingSettingsError = `Could not change the log folder: ${errorMessage(error)}`;
        },
        onFinally: () => {
          loggingSettingsBusy = false;
        },
      },
    );
    loggingSettingsSaveInFlight = saveRequest;
    try {
      await saveRequest;
    } finally {
      if (loggingSettingsSaveInFlight === saveRequest) {
        loggingSettingsSaveInFlight = null;
      }
    }
  }

  function closeSettings() {
    if (backupBusy) {
      return;
    }
    loggingSettingsRequests.invalidate();
    loggingSettingsLoading = false;
    loggingSettingsBusy = false;
    settingsOpen = false;
    closeDialog();
  }

  function reportSessionCloseError(sessionLabel: string, logPath: string, message: string) {
    const details = [
      `Could not finish closing ${sessionLabel}: ${message}`,
      logPath ? `Log file: ${logPath}` : "",
    ].filter(Boolean).join(". ");
    sessionCloseErrors = appendSessionCloseError(
      sessionCloseErrors,
      { id: nextSessionCloseErrorId++, message: details },
    );
  }

  function toggleSidebar(focusTarget?: HTMLElement) {
    if (modalDialogOpen()) {
      return;
    }
    if (sidebarVisible && document.activeElement instanceof HTMLElement && document.activeElement.closest(".sidebar-shell")) {
      // Keep focus on a visible control when the sidebar hides.
      const requestedTarget = focusTarget?.isConnected && !focusTarget.closest(".sidebar-shell")
        ? focusTarget
        : sidebarToggleButton;
      (requestedTarget ?? document.querySelector<HTMLButtonElement>(".linux-window-header [data-menu-trigger]"))?.focus();
    }
    sidebarVisible = !sidebarVisible;
    persistPreference(preferenceKeys.sidebarVisible, String(sidebarVisible));
  }

  function toggleTilingMode() {
    if (modalDialogOpen()) {
      return;
    }
    tilingMode = !tilingMode;
    persistPreference(preferenceKeys.tilingMode, String(tilingMode));
  }

  function setSidebarCompact(compact: boolean) {
    sidebarCompact = compact;
    persistPreference(preferenceKeys.sidebarCompact, String(compact));
  }

  function rememberTerminalPasteDelay(delayMs: number) {
    terminalPasteDelayMs = normalizeTerminalPasteDelay(delayMs);
    persistPreference(preferenceKeys.terminalPasteDelayMs, String(terminalPasteDelayMs));
  }

  function setTerminalSendLinesEnabled(enabled: boolean) {
    terminalSendLinesEnabled = enabled;
    persistPreference(preferenceKeys.terminalSendLinesEnabled, String(enabled));
  }

  function setSFTPOverrideEnabled(enabled: boolean) {
    localStorage.setItem(preferenceKeys.sftpOverrideEnabled, String(enabled));
    sftpOverrideEnabled = enabled;
  }

  async function setSFTPExecutable(executable: string) {
    const requestId = sftpExecutableRequests.next();
    await Sessions.ValidateSFTPExecutable(executable);
    if (!sftpExecutableRequests.isCurrent(requestId)) return;
    // Executables are local to this machine and are excluded from backups.
    localStorage.setItem(preferenceKeys.sftpExecutable, executable);
    sftpExecutable = executable;
  }

  function setRightClickToPaste(enabled: boolean) {
    rightClickToPaste = enabled;
    persistPreference(preferenceKeys.rightClickToPaste, String(rightClickToPaste));
  }

  function setCopyOnSelection(enabled: boolean) {
    copyOnSelection = enabled;
    persistPreference(preferenceKeys.copyOnSelection, String(copyOnSelection));
  }

  function setTerminalPasteWarningsDisabled(disabled: boolean) {
    terminalPasteWarningsDisabled = disabled;
    persistPreference(preferenceKeys.terminalPasteWarningsDisabled, String(disabled));
  }

  function toggleBroadcastBar() {
    if (modalDialogOpen() || broadcastSending || liveBroadcast !== null) {
      return;
    }
    if (broadcastBarOpen) {
      closeBroadcastBar();
    } else {
      liveBroadcastError = "";
      broadcastBarOpen = true;
    }
  }

  function setBroadcastMode(mode: BroadcastMode) {
    broadcastMode = mode;
    persistPreference(preferenceKeys.broadcastMode, mode);
  }

  function closeBroadcastBar(restoreTerminalFocus = true) {
    if (liveBroadcast !== null) {
      stopLiveBroadcast("Live broadcast stopped because another action opened.");
    }
    if (!broadcastBarOpen || broadcastSending || broadcastConfirming) {
      return;
    }
    broadcastBarOpen = false;
    if (restoreTerminalFocus) {
      terminalFocusRequest++;
    }
  }

  function resizeSidebar(width: number) {
    sidebarWidth = Math.max(sidebarMinimumWidth, Math.round(width));
  }

  function finishSidebarResize(width: number) {
    persistPreference(preferenceKeys.sidebarWidth, String(Math.round(width)));
  }

  function openTab(connection: Connection | null, autofocus = true, useTiling = tilingMode) {
    return openSession(connection, "ssh", autofocus, useTiling);
  }

  function openSFTP(connection: Connection) {
    openSession(connection, "sftp", true);
  }

  function focusedSession(): AppSession | null {
    const sessionId = focusedSessionId(tabs, activeId);
    return sessions.find((candidate) => candidate.id === sessionId) ?? null;
  }

  function openSFTPForFocusedSession() {
    if (modalDialogOpen()) {
      return;
    }
    const session = focusedSession();
    if (session === null) {
      return;
    }
    if (session.unavailable) {
      operationError = "This pane has no available saved connection for SFTP.";
      return;
    }
    if (session.connection === null) {
      operationError = "SFTP needs an SSH connection; the focused session is a local shell.";
      return;
    }
    openSession(session.connection, "sftp", true, true);
  }

  function openSession(connection: Connection | null, command: SessionCommand, autofocus: boolean, useTiling = tilingMode) {
    if (closeConfirmation !== null) {
      return false;
    }
    const placement = placeNewSession(tabs, activeId, nextSessionId, useTiling, nextTabId);
    // Joining a workspace never counts; only a new tab can exceed the limit.
    if (placement.tabs.length > maximumTabs) {
      operationError = `No more than ${maximumTabs} tabs can be open.`;
      return false;
    }
    if (liveBroadcast !== null) {
      stopLiveBroadcast("Live broadcast stopped because another session was opened.");
    }
    operationError = "";
    // The session keeps its own copy; editing the saved connection later does not change it.
    const session: AppSession = {
      id: nextSessionId++,
      connection: connection === null ? null : structuredClone($state.snapshot(connection)),
      command,
      status: "connecting",
      processInstanceId: null,
      autofocus,
    };
    sessions.push(session);
    tabs = placement.tabs;
    activateTab(placement.activeId);
    nextTabId = placement.nextTabId;
    return true;
  }

  // Removing sessions unmounts their panes, which closes their processes.
  function workspaceState(): WorkspaceState<AppSession> {
    return { tabs, sessions, activeId };
  }

  function applyTabLayout(nextTabs: Tab[]) {
    if (liveBroadcast !== null) {
      const reason = liveBroadcastLayoutInvalidationReason(activeId, tabs, nextTabs);
      if (reason !== null) {
        // Stop and discard queued input before the new layout can receive input.
        stopLiveBroadcast(reason);
      }
    }
    tabs = nextTabs;
  }

  function applyWorkspaceState(state: WorkspaceState<AppSession>) {
    applyTabLayout(state.tabs);
    sessions = state.sessions;
    activateTab(state.activeId);
  }

  function closeTab(id: number) {
    const next = closeTabState(workspaceState(), id);
    if (next) {
      applyWorkspaceState(next);
    }
  }

  function closeSession(sessionId: number) {
    const next = closeSessionState(workspaceState(), sessionId);
    if (next) {
      applyWorkspaceState(next);
    }
  }

  function requestCloseActiveSession() {
    if (activeTab?.kind === "session") {
      requestClose({ kind: "session", id: activeTab.sessionId });
    } else if (activeTab?.kind === "workspace") {
      requestClose({ kind: "session", id: activeTab.selectedSessionId });
    }
  }

  function handleTerminalPasteConfirmationChange(
    sessionId: number,
    confirming: boolean,
    dismiss?: () => void,
  ) {
    if (!confirming && terminalPasteConfirmingSessionId !== sessionId) {
      return;
    }
    terminalPasteConfirmingSessionId = confirming ? sessionId : null;
    terminalPasteConfirmationDismiss = confirming ? dismiss ?? null : null;
  }

  function handleMenuCloseTab() {
    if (workspaceDialogOpen) {
      workspaceDialog?.dismiss();
    } else if (settingsOpen) {
      closeSettings();
    } else if (closeConfirmation) {
      closeConfirmationDialog?.dismiss();
    } else if (broadcastConfirming) {
      broadcastBar?.dismissConfirmation();
    } else if (terminalPasteConfirmingSessionId !== null) {
      terminalPasteConfirmationDismiss?.();
    } else if (importing) {
      importDialog?.dismiss();
    } else if (moving) {
      moveDialog?.dismiss();
    } else if (folderAction) {
      folderDialog?.dismiss();
    } else if (editing) {
      connectionDialog?.dismiss();
    } else if (picking) {
      quickOpenDialog?.dismiss();
    } else if (activeId !== null) {
      requestCloseActiveSession();
    }
  }

  function closeApplicationWindow() {
    WailsWindow.Close().catch((error) => console.error("Could not close the SSHBrowse window", error));
  }

  function minimiseApplicationWindow() {
    WailsWindow.Minimise().catch((error) => console.error("Could not minimise the SSHBrowse window", error));
  }

  function sessionsForCloseTarget(target: CloseTarget): AppSession[] {
    return sessionsForCloseTargetState(target, tabs, sessions);
  }

  function closeTarget(target: CloseTarget) {
    const next = closeTargetState(workspaceState(), target);
    if (next) {
      applyWorkspaceState(next);
    }
  }

  function requestClose(target: CloseTarget) {
    if (modalDialogOpen()) {
      return;
    }
    if (liveBroadcast !== null) {
      stopLiveBroadcast("Live broadcast stopped because a session action was opened.");
    }
    const targetSessions = sessionsForCloseTarget(target);
    if (targetSessions.length === 0) {
      return;
    }
    const confirmation = closeConfirmationFor(target, tabs, sessions, displayLabels);
    if (!confirmation) {
      closeTarget(target);
      return;
    }

    rememberDialogFocus();
    closeConfirmation = confirmation;
  }

  function finishClose(confirmed: boolean) {
    const request = closeConfirmation;
    closeConfirmation = null;
    if (!request || !confirmed) {
      closeDialog();
      return;
    }

    // Resolve the target again after the dialog. A pane may have exited while
    // the confirmation was open; closed panes need no second warning.
    const currentSessions = sessionsForCloseTarget(request.target)
      .filter((session) => request.sessionIds.includes(session.id));
    if (currentSessions.length > 0) {
      closeTarget(request.target);
    }
    closeDialog();
  }

  function selectSession(sessionId: number) {
    const next = selectSessionState(tabs, sessionId);
    if (next) {
      applyTabLayout(next.tabs);
      activateTab(next.activeId);
    }
  }

  function tileTab(sourceTabId: number, targetTabId: number) {
    const next = tileTabState(tabs, sourceTabId, targetTabId, nextTabId);
    if (next) {
      applyTabLayout(next.tabs);
      activateTab(next.activeId);
      nextTabId = next.nextTabId;
    }
  }

  function detachSession(sessionId: number) {
    const next = detachSessionState(tabs, sessionId, nextTabId);
    if (next) {
      applyTabLayout(next.tabs);
      activateTab(next.activeId);
      nextTabId = next.nextTabId;
    }
  }

  function activateTab(id: number | null) {
    if (id !== activeId && liveBroadcast !== null) {
      stopLiveBroadcast("Live input stopped because you switched tabs.");
    }
    activeId = id;
  }

  function selectIndex(index: number) {
    const next = selectTabAt(tabs, index);
    if (next !== null) {
      activateTab(next);
      terminalFocusRequest++;
    }
  }

  function step(delta: number) {
    const next = stepTab(tabs, activeId, delta);
    if (next !== null) {
      activateTab(next);
      terminalFocusRequest++;
    }
  }

  function edit(connection: Connection) {
    if (modalDialogOpen() || scanningImport) {
      return;
    }
    closeBroadcastBar(false);
    rememberDialogFocus();
    bookmarkingSessionId = null;
    editing = { connection, mode: "edit" };
  }

  function bookmark(sessionId: number) {
    if (modalDialogOpen() || scanningImport) {
      return;
    }
    const session = sessions.find((candidate) => candidate.id === sessionId);
    if (session?.connection) {
      closeBroadcastBar(false);
      rememberDialogFocus();
      bookmarkingSessionId = sessionId;
      editing = { connection: session.connection, mode: "bookmark" };
    }
  }

  function openNewTabPicker(opener?: HTMLButtonElement) {
    if (!modalDialogOpen() && !scanningImport) {
      closeBroadcastBar(false);
      rememberDialogFocus(opener);
      picking = true;
    }
  }

  function openFromDialog(connection: Connection | null, asTile: boolean) {
    if (openTab(connection, true, asTile)) {
      // Restoring focus to the opener would reselect the previous tile.
      dialogReturnFocus = null;
    }
  }

  function newConnection(folder = "") {
    if (!modalDialogOpen() && !scanningImport) {
      closeBroadcastBar(false);
      rememberDialogFocus();
      bookmarkingSessionId = null;
      editing = { connection: { ...emptyConnection(), folder }, mode: "new" };
    }
  }

  function newLocalTerminal() {
    if (!modalDialogOpen() && !scanningImport) {
      openTab(null, true, false);
    }
  }

  type TextControl = HTMLInputElement | HTMLTextAreaElement;

  function focusedTextControl(): TextControl | null {
    const active = document.activeElement;
    if (active instanceof HTMLTextAreaElement) {
      return active;
    }
    if (active instanceof HTMLInputElement && active.selectionStart !== null) {
      return active;
    }
    return null;
  }

  function replaceTextControlSelection(control: TextControl, text: string) {
    if (control.disabled || control.readOnly || document.activeElement !== control) {
      return;
    }
    const start = control.selectionStart ?? control.value.length;
    const end = control.selectionEnd ?? start;
    control.setRangeText(text, start, end, "end");
    control.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function handleFormEditAction(action: EditMenuAction) {
    const control = focusedTextControl();
    if (control !== null) {
      const start = control.selectionStart ?? 0;
      const end = control.selectionEnd ?? start;
      switch (action) {
        case "copy":
          if (end > start) {
            void Clipboard.SetText(control.value.slice(start, end)).catch((err) => console.warn("Could not copy form text", err));
          }
          return;
        case "cut":
          if (end > start && !control.disabled && !control.readOnly) {
            const selected = control.value.slice(start, end);
            void Clipboard.SetText(selected)
              .then(() => replaceTextControlSelection(control, ""))
              .catch((err) => console.warn("Could not cut form text", err));
          }
          return;
        case "paste":
          void Clipboard.Text()
            .then((text) => replaceTextControlSelection(control, text))
            .catch((err) => console.warn("Could not read the clipboard for form paste", err));
          return;
        case "selectAll":
          control.select();
          return;
        case "undo":
        case "redo":
          document.execCommand(action);
          return;
      }
    }

    const active = document.activeElement;
    if (active instanceof HTMLElement && active.isContentEditable) {
      if (action === "paste") {
        void Clipboard.Text()
          .then((text) => {
            if (document.activeElement === active) {
              document.execCommand("insertText", false, text);
            }
          })
          .catch((err) => console.warn("Could not read the clipboard for editable paste", err));
        return;
      }
      if (action === "selectAll" || action === "copy" || action === "cut" || action === "undo" || action === "redo") {
        document.execCommand(action);
      }
    }
  }

  function handleEditMenuAction(event: { data: unknown }) {
    if (!isEditMenuAction(event.data)) {
      return;
    }
    const active = document.activeElement;
    if (active instanceof Element && (active.closest(".term") !== null || active.closest("#saved-connections") !== null)) {
      return;
    }
    handleFormEditAction(event.data);
  }

  function emitEditMenuAction(action: EditMenuAction) {
    Events.Emit(editMenuEvent, action).catch((error) => console.error("Could not dispatch the Edit menu action", error));
  }

  function emitAboutMenuAction() {
    Events.Emit(aboutMenuEvent).catch((error) => console.error("Could not open the About dialog", error));
  }

  function emitCheckForUpdates() {
    if (backupBusy) return;
    startupPromptWanted = false;
    updatePrompt = null;
    if (updateReady) {
      openSettings();
      return;
    }
    Events.Emit(checkForUpdatesMenuEvent).catch((error) => {
      updateStatus = `Could not start the update check: ${errorMessage(error)}`;
      updateError = true;
      updateBusy = false;
    });
  }

  function setCheckUpdatesOnStartup(enabled: boolean) {
    if (backupBusy) return;
    checkUpdatesOnStartup = enabled;
    persistPreference(preferenceKeys.checkUpdatesOnStartup, String(enabled));
    if (!enabled) updatePrompt = null;
  }

  function openUpdateRelease() {
    if (!updateReleaseURL) return;
    Browser.OpenURL(updateReleaseURL).catch((error) => {
      updateStatus = `Could not open release notes: ${errorMessage(error)}`;
      updateError = true;
    });
  }

  function downloadFromUpdateNotice() {
    updatePrompt = null;
    openSettings();
    emitDownloadUpdate();
  }

  function emitDownloadUpdate() {
    if (backupBusy) return;
    updatePrompt = null;
    Events.Emit(updateDownloadRequestEvent).catch((error) => {
      updateStatus = `Could not start the update download: ${errorMessage(error)}`;
      updateError = true;
    });
  }

  function emitRestartUpdate() {
    if (backupBusy) return;
    Events.Emit(updateRestartRequestEvent).catch((error) => {
      updateStatus = `Could not restart to apply the update: ${errorMessage(error)}`;
      updateError = true;
      updateBusy = false;
    });
  }

  function handleApplicationShortcut(shortcut: ApplicationShortcut) {
    switch (shortcut) {
      case "newTab":
        openNewTabPicker();
        return;
      case "newLocalTerminal":
        newLocalTerminal();
        return;
      case "newSFTP":
        openSFTPForFocusedSession();
        return;
      case "newConnection":
        newConnection();
        return;
      case "closeTab":
        handleMenuCloseTab();
        return;
      case "toggleSidebar":
        toggleSidebar();
        return;
      case "settings":
        openSettings();
        return;
      case "editUndo":
        emitEditMenuAction("undo");
        return;
      case "editRedo":
        emitEditMenuAction("redo");
        return;
      case "editCut":
        emitEditMenuAction("cut");
        return;
      case "editCopy":
        emitEditMenuAction("copy");
        return;
      case "editPaste":
        emitEditMenuAction("paste");
        return;
      case "editSelectAll":
        emitEditMenuAction("selectAll");
        return;
      case "increaseFont":
        onTerminalFontCommand("increase");
        return;
      case "decreaseFont":
        onTerminalFontCommand("decrease");
        return;
      case "resetFont":
        onTerminalFontCommand("reset");
        return;
      case "minimise":
        minimiseApplicationWindow();
        return;
      case "quit":
        closeApplicationWindow();
        return;
    }
  }

  function duplicateConnection(connection: Connection, folder = connection.folder) {
    if (modalDialogOpen() || scanningImport) {
      return;
    }
    closeBroadcastBar(false);
    rememberDialogFocus();
    const duplicate = structuredClone($state.snapshot(connection));
    duplicate.id = "";
    duplicate.folder = folder;
    duplicate.provenance = null;
    bookmarkingSessionId = null;
    editing = { connection: duplicate, mode: "duplicate" };
  }

  function copyConnection(connection: Connection) {
    copiedConnection = structuredClone($state.snapshot(connection));
  }

  function requestMove(list: Connection[]) {
    if (modalDialogOpen() || scanningImport) {
      return;
    }
    closeBroadcastBar(false);
    rememberDialogFocus();
    moving = list;
  }

  async function moveToFolder(list: Connection[], folder: string) {
    await moveConnections(list, folder);
    operationError = "";
  }

  async function moveFromSidebar(list: Connection[], folder: string) {
    try {
      await moveToFolder(list, folder);
    } catch (error) {
      operationError = `Could not move connections: ${errorMessage(error)}`;
    }
  }

  async function reorderFromSidebar(ids: string[], targetId: string, after: boolean) {
    try {
      await reorderConnections(ids, targetId, after);
      operationError = "";
    } catch (error) {
      operationError = `Could not reorder connections: ${errorMessage(error)}`;
    }
  }

  function requestFolderAction(action: FolderAction) {
    if (modalDialogOpen() || scanningImport) {
      return;
    }
    closeBroadcastBar(false);
    rememberDialogFocus();
    folderAction = action;
  }

  // Moving a folder is a rename that keeps its own name under the new parent.
  async function moveFolder(path: string, newParent: string) {
    try {
      await renameFolder(path, joinFolderPath(newParent, folderBaseName(path)));
      operationError = "";
    } catch (error) {
      operationError = `Could not move folder: ${errorMessage(error)}`;
    }
  }

  // Only an empty folder can be deleted, so there is no confirmation; the
  // store's refusal for a non-empty one is shown as the error.
  async function removeFolder(path: string) {
    if (modalDialogOpen() || scanningImport) {
      return;
    }
    try {
      await deleteFolder(path);
      operationError = "";
    } catch (error) {
      operationError = `Could not delete folder: ${errorMessage(error)}`;
    }
  }

  async function removeConnections(list: Connection[]) {
    if (modalDialogOpen() || scanningImport) {
      return;
    }
    closeBroadcastBar(false);
    try {
      if (await deleteConnections(list)) {
        operationError = "";
      }
    } catch (error) {
      operationError = `Could not delete connections: ${errorMessage(error)}`;
    }
  }

  function pasteConnection(folder: string) {
    if (copiedConnection) {
      duplicateConnection(copiedConnection, folder);
    }
  }

  async function save(connection: Connection) {
    const saved = await saveConnection(connection);
    const session = sessions.find((candidate) => candidate.id === bookmarkingSessionId);
    if (session) {
      session.connection = saved;
    }
    return saved;
  }

  function onKeydown(event: KeyboardEvent) {
    if (closing) {
      event.preventDefault();
      return;
    }
    if (terminalSearchShortcutFor(event, shortcutPlatform)) {
      event.preventDefault();
      findInTerminal();
      return;
    }
    const applicationShortcut = pageApplicationShortcutFor(event);
    if (applicationShortcut !== null) {
      event.preventDefault();
      handleApplicationShortcut(applicationShortcut);
      return;
    }
    if (settingsOpen) {
      const fontCommand = terminalFontCommandFor(event, shortcutPlatform);
      if (fontCommand !== null) {
        event.preventDefault();
        onInterfaceScaleCommand(fontCommand);
      }
      return;
    }
    if (modalDialogOpen()) {
      return;
    }
    const fontCommand = terminalFontCommandFor(event, shortcutPlatform);
    if (fontCommand !== null && (activeId === null || zoomTarget === "sidebar")) {
      event.preventDefault();
      onInterfaceScaleCommand(fontCommand);
      return;
    }
    const command = tabCommandFor(event);
    if (command === null) {
      return;
    }
    event.preventDefault();
    switch (command.kind) {
      case "select":
        selectIndex(command.index);
        break;
      case "last":
        selectIndex(tabs.length - 1);
        break;
      case "next":
        step(1);
        break;
      case "previous":
        step(-1);
        break;
    }
  }

  function onTerminalFontCommand(command: TerminalFontCommand) {
    if (settingsOpen) {
      onInterfaceScaleCommand(command);
      return;
    }
    if (modalDialogOpen()) {
      return;
    }
    if (activeId === null || zoomTarget === "sidebar") {
      onInterfaceScaleCommand(command);
      return;
    }
    const detail: TerminalFontEventDetail = {
      command,
      sessionIds: liveBroadcast?.snapshot.map((target) => target.logicalSessionId) ?? [],
    };
    window.dispatchEvent(new CustomEvent<TerminalFontEventDetail>(terminalFontEvent, {
      detail,
    }));
  }

  function onInterfaceScaleCommand(command: TerminalFontCommand) {
    let nextScale = interfaceScale;
    switch (command) {
      case "increase":
        nextScale = Math.min(interfaceScaleMaximum, interfaceScale + interfaceScaleStep);
        break;
      case "decrease":
        nextScale = Math.max(interfaceScaleMinimum, interfaceScale - interfaceScaleStep);
        break;
      case "reset":
        nextScale = interfaceScaleDefault;
        break;
    }
    setInterfaceScale(nextScale);
  }

  function handleAppFocusIn(event: FocusEvent) {
    if (!(event.target instanceof HTMLElement)) {
      return;
    }
    if (event.target.closest(".sidebar-shell")) {
      zoomTarget = "sidebar";
    } else if (event.target.closest(".main")) {
      zoomTarget = "terminal";
    }
  }

  function setInterfaceScale(nextScale: number) {
    const boundedScale = Math.min(interfaceScaleMaximum, Math.max(interfaceScaleMinimum, Math.round(nextScale * 10) / 10));
    if (boundedScale === interfaceScale) {
      return;
    }
    interfaceScale = boundedScale;
    persistPreference(preferenceKeys.interfaceScale, String(boundedScale));
  }

  function emptySSHConfigScan(): SSHConfigScan {
    return { candidates: [], warnings: [], shouldPrompt: false };
  }

  async function openSSHConfigImport(firstRun = false) {
    if (modalDialogOpen() || scanningImport) {
      return;
    }
    scanningImport = true;
    try {
      const scan = await scanSSHConfig();
      if (modalDialogOpen() || (firstRun && !scan.shouldPrompt)) {
        return;
      }
      closeBroadcastBar(false);
      rememberDialogFocus();
      importing = { scan, firstRun };
    } catch (err) {
      if (!firstRun && !modalDialogOpen()) {
        closeBroadcastBar(false);
        rememberDialogFocus();
        importing = { scan: emptySSHConfigScan(), firstRun: false, initialError: String(err) };
      } else {
        // Preserve a newer modal and its focus; suppressed scan errors remain in the console.
        console.error(err);
      }
    } finally {
      scanningImport = false;
    }
  }

  function reloadPreferences() {
    try {
      const preferences = loadPreferences(localStorage);
      broadcastMode = loadBroadcastMode(localStorage);
      sidebarWidth = preferences.sidebarWidth;
      sidebarCompact = preferences.sidebarCompact;
      sidebarVisible = preferences.sidebarVisible;
      tilingMode = preferences.tilingMode;
      terminalPasteWarningsDisabled = preferences.terminalPasteWarningsDisabled;
      terminalPasteDelayMs = preferences.terminalPasteDelayMs;
      terminalSendLinesEnabled = preferences.terminalSendLinesEnabled;
      rightClickToPaste = preferences.rightClickToPaste;
      copyOnSelection = preferences.copyOnSelection;
      checkUpdatesOnStartup = preferences.checkUpdatesOnStartup;
      themeName = preferences.themeName;
      customPalette = preferences.customPalette;
      terminalColors = preferences.terminalColors;
      uiSize = preferences.uiSize;
      terminalFontSize = preferences.terminalFontSize;
      terminalFontName = preferences.terminalFontName;
      terminalScrollbackLines = preferences.terminalScrollbackLines;
      document.documentElement.dataset.theme = themeName;
      document.documentElement.dataset.terminalColors = terminalColors;
      document.documentElement.dataset.uiSize = uiSize;
      interfaceScale = preferences.interfaceScale;
      applyCustomTheme(document.documentElement, customPalette, themeName === "custom", terminalColors === "neutral");
    } catch {
      // Preferences are optional; use the safe defaults when storage is unavailable.
    }

    updateWindowsChrome(themeName);
  }

  async function completeBackupImport(preferencesChanged: boolean) {
    if (preferencesChanged) {
      reloadPreferences();
      preferenceRevision++;
    }
    copiedConnection = null;
    await loadConnections();
  }

  onMount(() => {
    reloadPreferences();
    if (macWindowChrome) {
      try {
        const override = loadSFTPOverride(localStorage);
        sftpExecutable = override.executable;
        sftpOverrideEnabled = override.enabled;
      } catch {
        // Restricted storage leaves the system client selected.
      }
      void System.Environment().then(({ Arch }) => {
        if (Arch === "arm64") sftpHomebrewHint = "/opt/homebrew/opt/openssh/bin/sftp";
        if (Arch === "amd64") sftpHomebrewHint = "/usr/local/opt/openssh/bin/sftp";
      }).catch(() => {
        // Manual entry still works without a hint.
      });
    }
    const offClosing = Events.On("application:closing", () => { closing = true; });

    void loadConnections()
      .catch((error) => {
        operationError = `Could not read saved connections: ${errorMessage(error)}`;
      })
      .then(loadWorkspaces)
      .then(() => openSSHConfigImport(true))
      .catch((error) => {
        workspaceError = `Could not read saved layouts: ${errorMessage(error)}`;
      });

    // While a dialog is up, Close Tab dismisses it and other shortcuts wait.
    const offNewTab = Events.On("menu:newTab", () => openNewTabPicker());
    const offNewLocalTerminal = Events.On("menu:newLocalTerminal", newLocalTerminal);
    const offNewSFTP = Events.On("menu:newSFTP", openSFTPForFocusedSession);
    const offNewConnection = Events.On("menu:newConnection", () => {
      newConnection();
    });
    const offImportSSHConfig = Events.On("menu:importSSHConfig", () => {
      openSSHConfigImport();
    });
    const offWorkspaces = Events.On("menu:workspaces", () => openWorkspaces());
    const offStartRecording = Events.On(startRecordingMenuEvent, (event: { data?: unknown }) => requestRecording(true, event.data));
    const offStopRecording = Events.On(stopRecordingMenuEvent, (event: { data?: unknown }) => requestRecording(false, event.data));
    const offCloneSession = Events.On(cloneSessionMenuEvent, (event: { data?: unknown }) => handleSessionMenuAction(event.data, "clone"));
    const offDetachSession = Events.On(detachSessionMenuEvent, (event: { data?: unknown }) => handleSessionMenuAction(event.data, "detach"));
    const offCloseSession = Events.On(closeSessionMenuEvent, (event: { data?: unknown }) => handleSessionMenuAction(event.data, "close"));
    const offCloseTab = Events.On("menu:closeTab", handleMenuCloseTab);
    const offFontIncrease = Events.On("menu:fontIncrease", () => onTerminalFontCommand("increase"));
    const offFontDecrease = Events.On("menu:fontDecrease", () => onTerminalFontCommand("decrease"));
    const offFontReset = Events.On("menu:fontReset", () => onTerminalFontCommand("reset"));
    const offSettings = Events.On("menu:settings", openSettings);
    const offToggleSidebar = Events.On("menu:toggleSidebar", () => toggleSidebar());
    const offToggleTiling = Events.On("menu:toggleTiling", toggleTilingMode);
    const offEditMenu = Events.On(editMenuEvent, handleEditMenuAction);
    const offFindTerminal = Events.On(findTerminalMenuEvent, () => findInTerminal());
    const offTerminalSearch = Events.On(terminalSearchMenuEvent, (event: { data: unknown }) => {
      const sessionId = Number(event.data);
      if (Number.isSafeInteger(sessionId)) {
        findInTerminal(sessionId);
      }
    });
    const offUpdateInfo = Events.On(updateInfoEvent, (event: { data: UpdateInfo }) => {
      updateInfo = event.data;
      if (!startupCheckScheduled && canCheckForUpdates(updateInfo.availability)) {
        startupCheckScheduled = true;
        if (checkUpdatesOnStartup) {
          // Automatic failures stay quiet; the manual check remains available.
          Events.Emit(startupUpdateCheckEvent).catch(() => {});
        }
      }
    });
    const offUpdateCheckResult = Events.On(updateCheckResultEvent, (event: { data: UpdateCheckResult }) => {
      const result = event.data;
      const applyResult = () => {
        if (!result.automatic) {
          startupPromptWanted = false;
          updatePrompt = null;
        }
        // A late background result must not replace a manual check or download.
        if (result.automatic && (!startupPromptWanted || updateBusy || updateReady)) return;
        if (result.error) {
          if (!result.automatic) {
            updateStatus = `Update check failed: ${result.error}`;
            updateError = true;
            if (result.checked) updateBusy = false;
          }
          return;
        }
        if (!result.checked) return;
        updateStatus = result.version ? `Version ${result.version} is available.` : "SSHBrowse is up to date.";
        updateAvailable = Boolean(result.version);
        updateError = false;
        updateBusy = false;
        updateReleaseURL = "";
        if (result.version) {
          updateReleaseURL = githubReleaseURL(result.releaseURL);
          if (result.automatic && startupPromptWanted && checkUpdatesOnStartup && updateReleaseURL) {
            updatePrompt = { version: result.version, releaseURL: updateReleaseURL };
          }
        }
      };

      if (!result.automatic && result.checked) {
        const startedAt = updateCheckStartedAt || Date.now();
        updateCheckStartedAt = 0;
        const remaining = Math.max(0, manualUpdateCheckMinimumDurationMs - (Date.now() - startedAt));
        if (remaining > 0) {
          updateCheckResultTimer = setTimeout(() => {
            updateCheckResultTimer = null;
            applyResult();
          }, remaining);
          return;
        }
      }
      applyResult();
    });
    const offUpdateStarted = Events.On(updateCheckStartedEvent, () => {
      if (updateCheckResultTimer !== null) {
        clearTimeout(updateCheckResultTimer);
        updateCheckResultTimer = null;
      }
      updateCheckStartedAt = Date.now();
      startupPromptWanted = false;
      updatePrompt = null;
      updateStatus = "Checking for updates…";
      updateError = false;
      updateBusy = true;
      updateAvailable = false;
      updateReleaseURL = "";
    });
    const offDownloadStarted = Events.On("wails:updater:download-started", () => {
      updatePrompt = null;
      updateStatus = "Downloading update…";
      updateError = false;
      updateBusy = true;
      updateAvailable = false;
    });
    const offDownloadProgress = Events.On("wails:updater:download-progress", (event: { data?: { written?: number; total?: number } }) => {
      const written = event.data?.written;
      const total = event.data?.total;
      if (typeof written === "number" && typeof total === "number" && total > 0) {
        updateStatus = `Downloading update… ${Math.max(0, Math.min(100, Math.floor((written / total) * 100)))}%`;
      }
    });
    const offVerifying = Events.On("wails:updater:verifying", () => {
      updateStatus = "Verifying update…";
    });
    const offInstalling = Events.On("wails:updater:installing", () => {
      updateStatus = "Installing update…";
    });
    const offUpdateReady = Events.On("wails:updater:update-ready", () => {
      updatePrompt = null;
      updateStatus = "Update ready. Restart to use the new version.";
      updateError = false;
      updateBusy = false;
      updateAvailable = false;
      updateReady = true;
    });
    const offUpdateError = Events.On("wails:updater:error", (event: { data: { stage?: string; message?: string } }) => {
      const summary = event.data?.stage === "check" ? "Update check failed" : "Update failed";
      updateStatus = event.data?.message ? `${summary}: ${event.data.message}` : `${summary}.`;
      updateError = true;
      updateBusy = false;
      updateAvailable = false;
    });
    Events.Emit(updateInfoRequestEvent).catch((error) => {
      updateStatus = `Could not read update information: ${errorMessage(error)}`;
      updateError = true;
    });
    window.addEventListener("keydown", onKeydown);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("sshbrowse:activation-click", handleWindowActivationClick);
    return () => {
      offClosing();
      offNewTab();
      offNewLocalTerminal();
      offNewSFTP();
      offNewConnection();
      offImportSSHConfig();
      offWorkspaces();
      offCloseTab();
      offStartRecording();
      offStopRecording();
      offCloneSession();
      offDetachSession();
      offCloseSession();
      offFontIncrease();
      offFontDecrease();
      offFontReset();
      offSettings();
      offToggleSidebar();
      offToggleTiling();
      offEditMenu();
      offFindTerminal();
      offTerminalSearch();
      offUpdateInfo();
      offUpdateCheckResult();
      offUpdateStarted();
      offDownloadStarted();
      offDownloadProgress();
      offVerifying();
      offInstalling();
      offUpdateReady();
      offUpdateError();
      if (updateCheckResultTimer !== null) clearTimeout(updateCheckResultTimer);
      window.removeEventListener("keydown", onKeydown);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("sshbrowse:activation-click", handleWindowActivationClick);
    };
  });
</script>

{#snippet sessionLoggingControl(sessionId: number)}
  {const control = $derived(sessions.find((session) => session.id === sessionId)?.loggingControl)}
  {#if control}{@render control.indicator()}{/if}
{/snippet}

<div
  class={["app", {
    "mac-window-chrome": macWindowChrome,
    "linux-window-chrome": linuxWindowChrome,
    "desktop-menu": desktopMenu,
  }]}
  style={`--interface-scale: ${interfaceScale};`}
  onfocusin={handleAppFocusIn}
>
  {#if desktopMenu}
    <DesktopHeader
      showWindowControls={linuxWindowChrome}
      {sidebarShortcut}
      onToggleSidebar={toggleSidebar}
      onToggleTiling={toggleTilingMode}
      {newTabShortcut}
      {newLocalShortcut}
      {newSFTPShortcut}
      {newConnectionShortcut}
      {closeTabShortcut}
      {findTerminalShortcut}
      {fontShortcuts}
      {minimiseShortcut}
      {quitShortcut}
      onnewtab={openNewTabPicker}
      onnewlocal={newLocalTerminal}
      onnewsftp={openSFTPForFocusedSession}
      onnewconnection={newConnection}
      onworkspaces={() => openWorkspaces()}
      onimport={() => openSSHConfigImport()}
      onclosetab={handleMenuCloseTab}
      {recordingCanStart}
      {recordingCanStop}
      onstartrecording={() => requestRecording(true)}
      onstoprecording={() => requestRecording(false)}
      onfont={onTerminalFontCommand}
      oneditaction={emitEditMenuAction}
      onfindterminal={() => findInTerminal()}
      onsettings={openSettings}
      settingsActive={settingsOpen}
      onabout={emitAboutMenuAction}
      onupdate={emitCheckForUpdates}
      onclosewindow={closeApplicationWindow}
      onminimise={minimiseApplicationWindow}
    />
  {/if}
  {#key preferenceRevision}
  <Sidebar
    visible={sidebarVisible}
    width={sidebarWidth}
    compact={sidebarCompact}
    {interfaceScale}
    inactive={settingsOpen}
    onsettings={openSettings}
    connections={connections.list}
    folders={folders.list}
    canpaste={copiedConnection !== null}
    onopen={openTab}
    onopensftp={openSFTP}
    onedit={edit}
    onduplicate={duplicateConnection}
    ondelete={removeConnections}
    onmove={moveFromSidebar}
    onreorder={reorderFromSidebar}
    onmoverequest={requestMove}
    oncopy={copyConnection}
    onpaste={pasteConnection}
    onnew={newConnection}
    onworkspaces={() => openWorkspaces()}
    {workspacesReady}
    onfoldercreate={(parent) => requestFolderAction({ kind: "create", parent })}
    onfolderrename={(path) => requestFolderAction({ kind: "rename", path })}
    onfolderdelete={removeFolder}
    onfoldermove={moveFolder}
    onresize={resizeSidebar}
    onresizeend={finishSidebarResize}
  />
  {/key}
  <div class="main" inert={settingsOpen} aria-hidden={settingsOpen}>
    {#if linuxWindowChrome}
      <div class="linux-session-toolbar">
        <button
          bind:this={sidebarToggleButton}
          class={["sidebar-toggle", { active: sidebarVisible }]}
          aria-label={sidebarVisible ? "Hide sidebar" : "Show sidebar"}
          aria-controls="saved-connections"
          aria-expanded={sidebarVisible}
          title={`${sidebarVisible ? "Hide" : "Show"} sidebar (${sidebarShortcut})`}
          onclick={() => toggleSidebar()}
          onpointerdown={(event) => event.preventDefault()}
        >
          <PanelLeft size={16} />
        </button>
        <div class="linux-tabbar-wrap">
          <TabBar
            {tabs}
            {sessions}
            {displayLabels}
            {activeId}
            recordingIndicator={sessionLoggingControl}
            {sessionMenu}
            isRecording={sessionIsRecording}
            onselect={activateTab}
            onclose={(id) => requestClose({ kind: "tab", id })}
            onbookmark={bookmark}
            onnew={openNewTabPicker}
            ondrop={tileTab}
          />
        </div>
        <button
          class={["linux-toolbar-action", { active: tilingMode }]}
          aria-pressed={tilingMode}
          aria-label="Tiling mode"
          title="Tile sessions opened from the sidebar"
          onclick={toggleTilingMode}
          onpointerdown={(event) => event.preventDefault()}
        >
          <LayoutGrid size={16} />
          <span>Tiling</span>
        </button>
        <button
          class={["linux-toolbar-action", { active: broadcastBarOpen || liveBroadcast !== null }]}
          aria-expanded={broadcastBarOpen}
          aria-controls="broadcast-command-bar"
          aria-label="Broadcast"
          title={`${broadcastBarOpen ? "Close" : "Open"} broadcast panel`}
          onclick={toggleBroadcastBar}
          onpointerdown={(event) => event.preventDefault()}
        >
          <Radio size={16} />
          <span>Broadcast</span>
        </button>
      </div>
    {:else}
      <div class={["toolbar", { inset: !sidebarVisible }]}>
      <button
        bind:this={sidebarToggleButton}
        class={["sidebar-toggle", { active: sidebarVisible }]}
        aria-label={sidebarVisible ? "Hide sidebar" : "Show sidebar"}
        aria-controls="saved-connections"
        aria-expanded={sidebarVisible}
        title={`${sidebarVisible ? "Hide" : "Show"} sidebar (${sidebarShortcut})`}
        onclick={() => toggleSidebar()}
        onpointerdown={(event) => event.preventDefault()}
      >
        <PanelLeft size={16} />
      </button>
      <TabBar
        {tabs}
        {sessions}
        {displayLabels}
        {activeId}
        recordingIndicator={sessionLoggingControl}
        {sessionMenu}
        isRecording={sessionIsRecording}
        onselect={activateTab}
        onclose={(id) => requestClose({ kind: "tab", id })}
        onbookmark={bookmark}
        onnew={openNewTabPicker}
        ondrop={tileTab}
      />
      <button
        class={["toolbar-action", { active: tilingMode }]}
        aria-pressed={tilingMode}
        aria-label="Tiling mode"
        title="Tile sessions opened from the sidebar"
        onclick={toggleTilingMode}
        onpointerdown={(event) => event.preventDefault()}
      >
        <LayoutGrid size={16} />
        <span class="toolbar-label">Tiling</span>
        <span class="toolbar-check" aria-hidden="true"><Check size={14} /></span>
      </button>
      <button
        class={["toolbar-action", { active: broadcastBarOpen || liveBroadcast !== null }]}
        aria-expanded={broadcastBarOpen}
        aria-controls="broadcast-command-bar"
        aria-label="Broadcast"
        title={`${broadcastBarOpen ? "Close" : "Open"} broadcast panel`}
        onclick={toggleBroadcastBar}
        onpointerdown={(event) => event.preventDefault()}
      >
        <Radio size={16} />
        <span class="toolbar-label">Broadcast</span>
      </button>
      </div>
    {/if}
    {#if workspaceError}
      <div class="operation-error" role="alert">
        <span>{workspaceError}</span>
        <button aria-label="Dismiss saved layout error" onclick={() => (workspaceError = "")}><X size={16} /></button>
      </div>
    {/if}
    {#if operationError}
      <div class="operation-error" role="alert">
        <span>{operationError}</span>
        <button aria-label="Dismiss error" title="Dismiss" onclick={() => (operationError = "")}><X size={16} /></button>
      </div>
    {/if}
    {#each sessionCloseErrors as closeError (closeError.id)}
      <div class="operation-error" role="alert">
        <span>{closeError.message}</span>
        <button
          aria-label="Dismiss session close error"
          title="Dismiss"
          onclick={() => (sessionCloseErrors = dismissSessionCloseError(sessionCloseErrors, closeError.id))}
        ><X size={16} /></button>
      </div>
    {/each}
    {#if broadcastBarOpen}
      <BroadcastBar
        bind:this={broadcastBar}
        recipients={currentBroadcastRecipients}
        {activeId}
        focusedId={focusedSessionId(tabs, activeId)}
        mode={broadcastMode}
        onmodechange={setBroadcastMode}
        enabled={!modalDialogOpen()}
        {liveBroadcast}
        broadcastError={liveBroadcastError}
        sendCommand={sendBroadcastCommand}
        startLiveBroadcast={startLiveBroadcast}
        stopLiveBroadcast={() => stopLiveBroadcast()}
        onclose={closeBroadcastBar}
        onsendingchange={(sending) => (broadcastSending = sending)}
        onconfirmationchange={(confirming) => (broadcastConfirming = confirming)}
      />
    {/if}
    <div
      class={["panes", { workspace: activeWorkspace !== null }]}
      style={activeTileGrid ? `--tile-columns: ${activeTileGrid.columns}; --tile-rows: ${activeTileGrid.rows};` : undefined}
    >
      {#each sessions as session (session.id)}
        {const visible = $derived(activeTab !== null && sessionIds(activeTab).includes(session.id))}
        {const tiled = $derived(activeWorkspace?.sessionIds.includes(session.id) ?? false)}
        {const tileIndex = $derived(activeWorkspace?.sessionIds.indexOf(session.id) ?? -1)}
        {const placement = $derived(tiled ? activeTileGrid?.placements[tileIndex] ?? null : null)}
        {const selected = $derived(activeTab?.kind === "session"
          ? activeTab.sessionId === session.id
          : activeWorkspace?.selectedSessionId === session.id)}
        <div
          class={["session-frame", {
            visible,
            tiled,
            selected: tiled && selected,
          }]}
          style:order={tiled ? activeWorkspace?.sessionIds.indexOf(session.id) : 0}
          style:grid-column={placement ? `${placement.column} / span ${placement.columnSpan}` : undefined}
          style:grid-row={placement?.row}
        >
          {#if tiled}
            {const menu = $derived(sessionMenu(session.id, true))}
            <div
              class="tile-header"
              role="group"
              aria-label={`${sessionDisplayLabel(displayLabels, session.id)} session controls`}
              style:--custom-contextmenu={menu?.name}
              style:--custom-contextmenu-data={menu?.target}
              oncontextmenu={(event) => { if (!menu) event.preventDefault(); }}
            >
              <button
                class="tile-select"
                data-terminal-activation-target
                title={sessionDisplayLabel(displayLabels, session.id)}
                onpointerdown={(event) => event.preventDefault()}
                aria-label={`Select ${sessionDisplayLabel(displayLabels, session.id)}, ${sessionStatusLabel(session.status)}`}
                onclick={() => selectSession(session.id)}
              >
                <span
                  class={["tile-status", { connecting: session.status === "connecting", closed: session.status === "closed" }]}
                  aria-hidden="true"
                ></span>
                <span class="tile-name">{sessionDisplayLabel(displayLabels, session.id)}</span>
                <span
                  class={["tile-state", { connecting: session.status === "connecting", closed: session.status === "closed" }]}
                >{sessionStatusLabel(session.status)}</span>
              </button>
              {@render sessionLoggingControl(session.id)}
              {#if session.connection?.id === ""}
                <button
                  aria-label={`Save ${session.connection.name}`}
                  title="Save connection"
                  onclick={(event) => {
                    event.stopPropagation();
                    bookmark(session.id);
                  }}><Bookmark size={14} /></button
                >
              {/if}
              <button
                aria-label="Move to own tab"
                onpointerdown={(event) => event.preventDefault()}
                title="Move to own tab"
                onclick={(event) => {
                  event.stopPropagation();
                  detachSession(session.id);
                }}><Ungroup size={14} /></button
              >
              <button
                aria-label={`Close ${sessionDisplayLabel(displayLabels, session.id)}`}
                onpointerdown={(event) => event.preventDefault()}
                title="Close"
                onclick={(event) => {
                  event.stopPropagation();
                  requestClose({ kind: "session", id: session.id });
                }}><X size={14} /></button
              >
            </div>
          {/if}
          {#if session.unavailable}
            <div class="terminal-placeholder" role="status">
              <span>{session.unavailable.connectionId
                ? "Missing connection. Restore it and reopen the layout, or close this pane."
                : "Unsaved connection. Save it before creating a new layout."}</span>
            </div>
          {:else if terminalPaneComponent}
            {const TerminalPane = $derived(terminalPaneComponent)}
            <TerminalPane
              sessionId={session.id}
              sessionLabel={sessionDisplayLabel(displayLabels, session.id)}
              connection={session.connection}
              command={session.command}
              sftpExecutable={sftpOverrideEnabled && sftpExecutable ? sftpExecutable : null}
              {selected}
              autofocus={session.autofocus}
              focusRequest={terminalFocusRequest}
              shortcutsEnabled={!modalDialogOpen()}
              {rightClickToPaste}
              {copyOnSelection}
              {themeName}
              {customPalette}
              {terminalColors}
              {terminalFontName}
              defaultFontSize={terminalFontSize}
              scrollbackLines={terminalScrollbackLines}
              searchRequest={terminalSearchSessionId === session.id ? terminalSearchRequest : 0}
              onsearchopen={() => {
                if (liveBroadcast !== null) {
                  stopLiveBroadcast("Live broadcast stopped because terminal search opened.");
                }
              }}
              onstatus={(status) => (session.status = status)}
              onprocesschange={(processInstanceId) => updateTerminalProcess(session, processInstanceId)}
              onloggingcontrol={(control) => (session.loggingControl = control)}
              oninput={routeTerminalInput}
              onfocusout={handleTerminalFocusOut}
              onfont={onTerminalFontCommand}
              getBroadcastPasteState={getLiveBroadcastPasteState}
              pasteWarningsDisabled={terminalPasteWarningsDisabled}
              pasteDelayMs={terminalPasteDelayMs}
              sendLinesEnabled={terminalSendLinesEnabled}
              onpastedelaychange={rememberTerminalPasteDelay}
              onpacedpaste={pasteTerminalLines}
              validatepaste={validateTerminalPaste}
              onpasteconfirmationchange={(confirming, dismiss) => handleTerminalPasteConfirmationChange(session.id, confirming, dismiss)}
              onpastewarningschange={setTerminalPasteWarningsDisabled}
              onfocus={() => selectSession(session.id)}
              onclose={() => requestClose({ kind: "session", id: session.id })}
              oncloseerror={reportSessionCloseError}
            />
          {:else if terminalPaneLoadError}
            <div class="terminal-placeholder terminal-load-error" role="alert">
              <span>{terminalPaneLoadError}</span>
              <button type="button" onclick={retryTerminalPaneLoad}>Retry</button>
            </div>
          {:else}
            <div class="terminal-placeholder" role="status">Loading terminal…</div>
          {/if}
        </div>
      {/each}
      {#if sessions.length === 0}
        {const firstRun = $derived(connections.loaded && connections.list.length === 0)}
        <div class="empty" role="region" aria-labelledby="empty-session-title">
          <h1 id="empty-session-title">{firstRun ? "Get started" : "Open a session"}</h1>
          {#if firstRun}<p>Save a connection or connect once.</p>{/if}
          <div class="empty-actions">
            {#if firstRun}
              <button class="empty-action primary" onclick={() => newConnection()}>New connection</button>
            {/if}
            <button class={["empty-action", { primary: !firstRun }]} onclick={(event) => openNewTabPicker(event.currentTarget)}>Open session</button>
            <button class="empty-action" onclick={newLocalTerminal}>Local terminal</button>
          </div>
        </div>
      {/if}
    </div>
  </div>
  {#if settingsOpen}
    <SettingsPage
      sessionsOpen={sessions.length > 0}
      {backupBusy}
      onbackupcomplete={completeBackupImport}
      onbackupbusychange={(busy) => { backupBusy = busy; }}
      {themeName}
      {customPalette}
      {terminalColors}
      {uiSize}
      {interfaceScale}
      {terminalFontSize}
      {terminalFontName}
      {terminalScrollbackLines}
      {rightClickToPaste}
      {copyOnSelection}
      {terminalPasteWarningsDisabled}
      {sidebarWidth}
      {sidebarCompact}
      {terminalSendLinesEnabled}
      sftpExecutable={macWindowChrome ? sftpExecutable : null}
      {sftpOverrideEnabled}
      {sftpHomebrewHint}
      onsftpoverridechange={setSFTPOverrideEnabled}
      onsftpexecutablechange={setSFTPExecutable}
      {updateInfo}
      {updateStatus}
      {updateError}
      {updateBusy}
      {updateAvailable}
      {updateReady}
      {checkUpdatesOnStartup}
      {updateReleaseURL}
      loggingDirectory={loggingSettings.directory}
      {loggingSettingsLoading}
      {loggingSettingsReady}
      {loggingSettingsBusy}
      {loggingSettingsStatus}
      {loggingSettingsError}
      onreloadloggingsettings={() => { void loadLoggingSettings(); }}
      onstartupupdatechange={setCheckUpdatesOnStartup}
      onreleasenotes={openUpdateRelease}
      oncheckforupdates={emitCheckForUpdates}
      ondownloadupdate={emitDownloadUpdate}
      onrestartupdate={emitRestartUpdate}
      onthemechange={setThemeName}
      oncustompalettechange={setCustomPalette}
      onterminalcolorschange={setTerminalColors}
      onuisizechange={setUiSize}
      oninterfacescalechange={setInterfaceScale}
      onterminalfontsizechange={setTerminalFontSize}
      onterminalfontchange={setTerminalFontName}
      onterminalscrollbackchange={setTerminalScrollbackLines}
      oncompactchange={setSidebarCompact}
      onsendlineschange={setTerminalSendLinesEnabled}
      onrightclickpastechange={setRightClickToPaste}
      oncopyselectionchange={setCopyOnSelection}
      onpastewarningschange={setTerminalPasteWarningsDisabled}
      onchooseloggingdirectory={chooseLoggingDirectory}
      onclose={closeSettings}
    />
  {/if}
  {#if updatePrompt && updateAvailable && !updateBusy && !updateReady && !modalDialogOpen() && !scanningImport && !broadcastSending}
    <UpdateNotice
      release={updatePrompt}
      canDownload={updateInfo?.availability === "supported"}
      ondownload={downloadFromUpdateNotice}
      onreleasenotes={openUpdateRelease}
      onlater={() => { updatePrompt = null; }}
    />
  {/if}
</div>

{#if editing}
  <ConnectionForm
    {interfaceScale}
    bind:this={connectionDialog}
    connection={editing.connection}
    connections={connections.list}
    mode={editing.mode}
    folders={folderNames()}
    onsave={save}
    onconnect={(connection) => openFromDialog(connection, tilingMode)}
    ondelete={deleteConnection}
    onclose={() => { editing = null; closeDialog(); }}
  />
{/if}
{#if workspaceDialogOpen}
  <WorkspaceDialog
    bind:this={workspaceDialog}
    workspaces={savedWorkspaces}
    current={currentLayout}
    connections={connections.list}
    onsave={saveWorkspace}
    onrename={renameWorkspace}
    ondelete={deleteWorkspace}
    onopen={openSavedWorkspace}
    onclose={() => { workspaceDialogOpen = false; closeDialog(); }}
  />
{/if}
{#if moving}
  <MoveDialog bind:this={moveDialog} connections={moving} folders={folderNames()} onmove={moveToFolder} onclose={() => { moving = null; closeDialog(); }} />
{/if}
{#if folderAction}
  <FolderDialog bind:this={folderDialog} action={folderAction} oncreate={createFolder} onrename={renameFolder} onclose={() => { folderAction = null; closeDialog(); }} />
{/if}
{#if picking}
  <QuickOpen
    bind:this={quickOpenDialog}
    connections={connections.list}
    canTile={activeTab !== null && sessionIds(activeTab).length < maximumWorkspaceSessions}
    onpick={openFromDialog}
    onclose={() => { picking = false; closeDialog(); }}
  />
{/if}
{#if importing}
  <SSHConfigImport
    bind:this={importDialog}
    scan={importing.scan}
    firstRun={importing.firstRun}
    initialError={importing.initialError}
    folders={folderNames()}
    onimported={loadConnections}
    onclose={() => { importing = null; closeDialog(); }}
  />
{/if}
{#if closeConfirmation}
  <CloseConfirmDialog
    bind:this={closeConfirmationDialog}
    sessionNames={closeConfirmation.sessionNames}
    workspace={closeConfirmation.workspace}
    onclose={finishClose}
  />
{/if}
{#if closing}
  <ClosingSessions />
{/if}
<style>
  .app {
    --interface-scale: 1;
    --window-header-height: 40px;
    position: relative;
    display: flex;
    height: 100vh;
    background: var(--chrome);
    color: var(--chrome-foreground);
    font: var(--ui-font-body) var(--font-ui);
  }
  .app.mac-window-chrome {
    /* AppKit's window buttons do not scale with the web interface. */
    --window-header-height: calc(40px / var(--interface-scale));
  }
  .app.desktop-menu {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-rows: calc(var(--desktop-menu-height, 46px) * var(--interface-scale)) minmax(0, 1fr);
    min-width: 640px;
  }
  .app.desktop-menu:not(.linux-window-chrome) {
    --desktop-menu-height: 34px;
  }
  .app.desktop-menu > :global(.desktop-window-header) {
    grid-column: 1 / -1;
    grid-row: 1;
  }
  .app.desktop-menu > :global(.sidebar-shell) {
    grid-column: 1;
    grid-row: 2;
  }
  .app.desktop-menu > .main {
    grid-column: 2;
    grid-row: 2;
  }
  /* Keep terminal panes outside this list so scaling never changes xterm's font or character grid. */
  .app > :global(.sidebar-shell),
  .app > :global(.desktop-window-header),
  .app .main > :global(.linux-session-toolbar),
  .app .main > :global(.toolbar),
  .app .main > :global(.operation-error),
  .app .main > :global(.broadcast-bar),
  .app .main > .panes > .empty {
    zoom: var(--interface-scale);
  }
  .app .main > .panes > .empty {
    height: calc(100% / var(--interface-scale));
  }
  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--canvas);
  }
  .linux-session-toolbar {
    display: flex;
    flex: none;
    align-items: stretch;
    min-width: 0;
    height: 46px;
    border-bottom: 1px solid var(--toolbar-border);
    background: var(--toolbar);
  }
  .linux-tabbar-wrap {
    display: flex;
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }
  .linux-tabbar-wrap :global(.tabbar) {
    width: 100%;
    height: 46px;
    padding: 10px 8px 0;
    background: transparent;
  }
  .linux-tabbar-wrap :global(.tab) {
    height: 36px;
  }
  .linux-toolbar-action {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 7px;
    height: 32px;
    align-self: center;
    margin-right: 6px;
    min-width: 78px;
    padding: 0 10px;
    border: 0;
    border-left: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--toolbar-foreground);
    cursor: default;
    font: var(--ui-font-body) var(--font-ui);
  }
  .linux-toolbar-action:hover,
  .linux-toolbar-action:focus-visible,
  .linux-toolbar-action.active {
    background: var(--toolbar-control-hover);
    color: var(--toolbar-control-foreground);
  }
  .linux-toolbar-action.active {
    background: var(--toolbar-control);
    color: var(--toolbar-control-foreground);
  }
  .linux-toolbar-action:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -3px;
  }
  .toolbar {
    /* On macOS this strip also supplies the frameless drag region. */
    --wails-draggable: drag;
    container-type: inline-size;
    display: flex;
    flex: none;
    min-width: 0;
    height: var(--window-header-height);
    border-bottom: 1px solid var(--toolbar-border);
    background: var(--toolbar);
  }
  /* The traffic lights sit over this strip while the sidebar is hidden on macOS. */
  .toolbar.inset {
    padding-left: 0;
  }
  :global(.app.mac-window-chrome) .toolbar.inset {
    padding-left: calc(80px / var(--interface-scale));
  }
  .toolbar button {
    --wails-draggable: no-drag;
  }
  .operation-error {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 34px;
    padding: 5px 10px 5px 14px;
    border-bottom: 1px solid var(--border);
    background: var(--status-error-surface);
    color: var(--text-primary);
    font: var(--ui-font-small) var(--font-ui);
  }
  .operation-error button {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: 0;
    background: transparent;
    color: var(--status-error);
  }
  .sidebar-toggle {
    display: grid;
    width: 40px;
    height: 100%;
    flex: none;
    place-items: center;
    border: 0;
    border-right: 1px solid var(--toolbar-border);
    border-radius: 0;
    background: transparent;
    color: var(--toolbar-foreground);
    cursor: default;
  }
  .linux-session-toolbar .sidebar-toggle {
    width: 30px;
    height: 32px;
    align-self: center;
    margin: 0 5px;
    border: 0;
    border-radius: var(--radius-control);
  }
  .linux-session-toolbar .sidebar-toggle.active:not(:hover):not(:focus-visible) {
    background: transparent;
  }
  .sidebar-toggle:hover,
  .sidebar-toggle:focus-visible,
  .sidebar-toggle.active {
    background: var(--toolbar-control-hover);
    color: var(--toolbar-control-foreground);
  }
  .sidebar-toggle:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -3px;
  }
  .toolbar-action {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 30px;
    max-height: calc(100% - 4px);
    align-self: center;
    margin-right: 4px;
    padding: 0 9px;
    border: 0;
    border-left: 0;
    border-radius: var(--radius-control);
    background: transparent;
    color: var(--toolbar-foreground);
    cursor: default;
    font: var(--ui-font-small) var(--font-ui);
  }
  .toolbar-action:hover,
  .toolbar-action:focus-visible,
  .toolbar-action.active {
    background: var(--toolbar-control-hover);
    color: var(--toolbar-control-foreground);
  }
  .toolbar-action.active {
    background: var(--toolbar-control);
    color: var(--toolbar-control-foreground);
  }
  .toolbar-check {
    display: none;
    color: var(--toolbar-foreground);
    font-size: var(--ui-font-tiny);
    font-weight: 500;
    line-height: 1;
  }
  .toolbar-action.active .toolbar-check {
    display: inline;
  }
  .toolbar-action:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -3px;
  }
  @container (max-width: 600px) {
    .toolbar-action {
      width: 40px;
      padding: 0;
    }
    .toolbar-action .toolbar-label {
      display: none;
    }
  }
  .panes {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
    background: var(--canvas);
  }
  .panes.workspace {
    display: grid;
    gap: 1px;
    padding: 1px;
    background: var(--separator);
    grid-template-columns: repeat(var(--tile-columns, 1), minmax(0, 1fr));
    grid-template-rows: repeat(var(--tile-rows, 1), minmax(0, 1fr));
  }
  .session-frame {
    position: absolute;
    inset: 0;
    display: flex;
    min-width: 0;
    min-height: 0;
    flex-direction: column;
    visibility: hidden;
    background: var(--terminal-background);
    color: var(--terminal-foreground);
  }
  .terminal-placeholder {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px;
    color: var(--terminal-foreground);
    text-align: center;
  }
  .terminal-load-error button {
    padding: 4px 10px;
    border: 1px solid var(--toolbar-control);
    border-radius: 4px;
    background: var(--toolbar-control);
    color: var(--toolbar-control-foreground);
    cursor: pointer;
  }
  .session-frame.visible {
    visibility: visible;
  }
  .session-frame.tiled {
    container: terminal-session / inline-size;
    position: relative;
    inset: auto;
  }
  .session-frame.tiled.selected {
    z-index: 1;
  }
  .tile-header {
    overflow-x: auto;
    scrollbar-width: none;
    display: flex;
    align-items: center;
    gap: 7px;
    height: 28px;
    min-height: 28px;
    padding: 0 4px 0 9px;
    border-bottom: 1px solid var(--border-subtle);
    background: var(--surface);
    color: var(--text-secondary);
    font: var(--ui-font-small) var(--font-ui);
    user-select: none;
    zoom: var(--interface-scale);
  }
  .selected .tile-header {
    background: var(--selection-inactive);
    color: var(--text-primary);
    box-shadow: inset 2px 0 var(--accent);
  }
  .session-frame.tiled.selected:focus-within .tile-header {
    box-shadow: inset 2px 0 var(--accent), inset 0 -2px var(--focus-ring);
  }
  .tile-select:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: -2px;
  }
  .tile-status {
    width: 6px;
    height: 6px;
    flex: none;
    border-radius: 50%;
    background: var(--text-secondary);
  }
  .tile-status.connecting {
    border: 1px solid var(--text-secondary);
    background: transparent;
    animation: pulse 1.4s ease-in-out infinite;
  }
  .tile-status.closed {
    border: 1px solid var(--text-muted);
    border-radius: 2px;
    background: transparent;
  }
  .tile-header .tile-select {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 7px;
    width: auto;
    min-width: 0;
    padding: 0 3px 0 0;
    overflow: hidden;
    color: inherit;
    font: inherit;
    text-align: left;
  }
  .tile-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tile-state {
    flex: none;
    color: var(--text-muted);
    font-size: var(--ui-font-tiny);
  }
  .tile-header button {
    flex: none;
    display: grid;
    place-items: center;
    width: 21px;
    height: 21px;
    padding: 0;
    border: 0;
    border-radius: 5px;
    background: none;
    color: var(--text-muted);
  }
  .tile-header > button:not(.tile-select) {
    opacity: 0;
  }
  .tile-header:hover > button:not(.tile-select),
  .tile-header:focus-within > button:not(.tile-select),
  .session-frame.tiled.selected .tile-header > button:not(.tile-select) {
    opacity: 1;
  }
  @container terminal-session (max-width: 240px) {
    .tile-header {
      gap: 4px;
      padding-left: 4px;
    }
    .tile-state {
      display: none;
    }
  }
  .tile-header button:hover {
    background: var(--control-hover);
    color: var(--text-primary);
  }
  .empty {
    height: 100%;
    padding: 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: center;
    justify-content: center;
    color: var(--text-secondary);
    font: var(--ui-font-body) var(--font-ui);
    text-align: center;
  }
  .empty h1 {
    margin: 0;
    color: var(--text-primary);
    font-size: var(--ui-font-title);
    font-weight: 500;
    letter-spacing: -0.025em;
  }
  .empty p {
    margin: 0;
    color: var(--text-secondary);
    line-height: 1.5;
  }
  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 10px;
    margin-top: 10px;
  }
  .empty-action {
    min-height: 38px;
    padding: 8px 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-control);
    background: var(--surface-raised);
    color: var(--text-primary);
    font: inherit;
    font-weight: 500;
  }
  .empty-action.primary {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-foreground);
  }
  .empty-action:hover {
    border-color: var(--text-secondary);
    background: var(--surface-raised);
  }
  .empty-action.primary:hover:not(:disabled) {
    border-color: var(--accent);
    background: var(--accent-hover);
  }
</style>
