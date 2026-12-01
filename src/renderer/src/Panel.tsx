import { ArrowDown, ExternalLink } from "lucide-react";
import { useEffect, useReducer, useRef, useState, type CSSProperties } from "react";
import type { PanelAttachment, PanelQueuedMessage, PanelReply, PanelThreadCommand } from "../../shared/panel";
import {
  NEW_THREAD,
  threadKey,
  threadTarget,
  type OverlaySettings,
  type OverlayState,
  type SidebarThread,
  type ThreadRef,
} from "../../shared/types";
import { Composer, type ComposerHandle } from "./panel/Composer";
import { ImagePreview } from "./panel/ImagePreview";
import { MachinePicker, type MachineChoice } from "./panel/MachinePicker";
import { ProjectPicker } from "./panel/ProjectPicker";
import { Timeline } from "./panel/Timeline";
import { useImagePreview } from "./panel/useImagePreview";
import { activeRun, applyPanelMessage, forceStopNotice, initialState, needsReply, pendingRequests, presentRunStop } from "./panel/model";
import { useDraftFocus, useNewThreadDraft, type NewThreadDraft } from "./panel/useNewThreadDraft";
import { useQueuedEdit } from "./panel/useQueuedEdit";
import { useStopNotice } from "./panel/useStopNotice";

/**
 * The chat panel: a title row, the thread's timeline and a composer, all drawn here. Main owns the
 * socket and forwards the thread's projection; this file draws it. Pressing `+` opens the same panel on
 * the new-thread draft, where the composer starts a thread instead of joining one.
 */
export function Panel({ state, style }: { state: OverlayState; style: CSSProperties }) {
  const target = state.panel;
  const thread = threadTarget(target);
  const draftOpen = target === NEW_THREAD;
  const targetKey = target === null ? "none" : thread === null ? NEW_THREAD : threadKey(thread);
  const threadId = thread?.threadId ?? null;
  const [panel, dispatch] = useReducer(applyPanelMessage, targetKey, initialState);

  // The draft can start its thread on this PC or on a linked machine that answers.
  const draftMachines: MachineChoice[] = [
    { environmentId: null, label: "This PC" },
    ...state.machines
      .filter((machine) => machine.reachable && machine.environmentId !== state.localEnvironmentId)
      .map((machine) => ({ environmentId: machine.environmentId, label: machine.label })),
  ];

  const draft = useNewThreadDraft(
    draftOpen,
    draftMachines.flatMap((machine) => (machine.environmentId === null ? [] : [machine.environmentId])),
  );

  const remoteDraft = draftOpen && draft.info?.remote === true;
  const [composerOpen, setComposerOpen] = useState(false);
  const [text, setText] = useState("");
  const imagePreview = useImagePreview();
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showToEnd, setShowToEnd] = useState(false);
  const composer = useRef<ComposerHandle | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const lastScrollTop = useRef(0);
  const threadRef = useRef(threadId);
  const targetRef = useRef(targetKey);
  threadRef.current = threadId;
  targetRef.current = targetKey;

  // A new thread starts clean: no text, no unfolded composer.
  useEffect(() => {
    setComposerOpen(false);
    setText("");
    setFocused(false);
    setBusy(false);
    setShowToEnd(false);
    imagePreview.close();
    follow.current = true;
  }, [targetKey]);

  useDraftFocus(draftOpen && draft.info !== null, composer);

  useEffect(
    () =>
      window.overlay.onPanel((message) => {
        if ("threadId" in message && message.threadId !== threadRef.current) return;
        dispatch({ kind: "message", targetKey: targetRef.current, message });
      }),
    [],
  );

  // "Follow" while the reader is at the end; hold the position while they are reading further up.
  useEffect(() => {
    const element = scroller.current;

    if (element === null || !follow.current) return;
    element.scrollTop = element.scrollHeight;
    lastScrollTop.current = element.scrollTop;
  });

  // The focus hotkey opens the composer and puts the caret in it.
  useEffect(
    () =>
      window.overlay.onFocusComposer(() => {
        setComposerOpen(true);
        composer.current?.focus();
      }),
    [],
  );

  const view = panel.view;
  const reply = needsReply(view);
  const running = activeRun(view);
  const runStop = presentRunStop(view);
  const pending = pendingRequests(view);
  // A queued message being rewritten, and the last force stop's wording; both are per-target.
  const queuedEdit = useQueuedEdit(targetKey, view);
  const stopNotice = useStopNotice(targetKey);
  const { side, settings } = state;
  const known = knownThread(state, thread);
  const title = draftOpen ? "New thread" : view?.thread.title || known?.title || "Thread";
  const contextLabel = [known?.projectName, known?.environmentLabel].filter(Boolean).join(" · ");

  // This thread is connecting again with its own projection already drawn: the socket dropped and main
  // is reopening it, rather than a thread being read for the first time.
  const reconnecting = !draftOpen && panel.status === "connecting" && view !== null && view.thread.id === threadId;

  // A thread on another machine is read through this PC's T3 server, and acted on through its `/mcp`
  // endpoint. An approval has no `/mcp` call, so its card hands the thread to T3.
  const remote = thread !== null && state.localEnvironmentId !== null && thread.environmentId !== state.localEnvironmentId;

  const machine =
    remote && thread !== null
      ? (state.machines.find((candidate) => candidate.environmentId === thread.environmentId)?.label ?? null)
      : null;

  const openInT3 = remote && thread !== null ? () => window.overlay.openInT3(thread) : null;

  const statusLabel = draftOpen
    ? ""
    : panel.status === "ended"
      ? "Disconnected"
      : reconnecting
        ? "Reconnecting…"
        : panel.status === "connecting"
          ? "Connecting…"
          : running !== null
            ? "Working"
            : reply
              ? "Waiting for you"
              : "";

  const canCompose = draftOpen
    ? state.t3 === "connected" && draft.info !== null
    : thread !== null && panel.status !== "ended" && state.t3 === "connected" && view !== null;

  // A draft keeps its whole card open: the project picker lives on it.
  const folded = canCompose && !draftOpen && settings.compactComposer && !reply && !composerOpen && text === "" && !busy && !focused;
  const titleInCard = settings.titleInComposer && canCompose && !folded;
  const visible = target !== null;

  // A transition runs with the values of the state it moves to, so the closed state has none and closes at once.
  // The slide starts inside the gap to the sidebar, so the panel never draws over it.
  const entrance = visible
    ? state.panelEntrance === "slide"
      ? "transition-[opacity,translate] duration-220 ease-out"
      : ""
    : `opacity-0 ${side === "left" ? "motion-safe:-translate-x-1.5" : "motion-safe:translate-x-1.5"}`;

  const corner = side === "left" ? "right-0 cursor-nwse-resize" : "left-0 -scale-x-100 cursor-nesw-resize";

  // The chat window fades with the opacity slider, borders included; the composer card keeps its own surface.
  // SAFETY: these are CSS custom properties, which React writes through as strings; the stylesheet reads
  // them inside color-mix() below.
  const chatStyle = {
    "--t3-chat-bg": "color-mix(in srgb, var(--t3-background) var(--t3-chat-opacity), transparent)",
    "--t3-chat-border": "color-mix(in srgb, var(--t3-border) var(--t3-chat-opacity), transparent)",
  } as CSSProperties;

  const historyClass = [
    "panel-scroll h-full w-full overflow-y-auto rounded-b-[12px] border bg-[var(--t3-chat-bg)] border-[var(--t3-chat-border)]",
    titleInCard ? "rounded-t-[12px] border-t" : "border-t-0",
    canCompose && !folded ? "rounded-b-none border-b-0" : "",
  ].join(" ");

  const onScroll = () => {
    const element = scroller.current;

    if (!element) return;
    const atEnd = element.scrollTop + element.clientHeight >= element.scrollHeight - 8;

    // New rows grow the history while the reader is at the end; only scrolling up leaves it.
    if (element.scrollTop < lastScrollTop.current) follow.current = false;

    if (atEnd) follow.current = true;
    lastScrollTop.current = element.scrollTop;
    setShowToEnd(!atEnd);
  };

  const scrollToEnd = () => {
    follow.current = true;
    setShowToEnd(false);
    const element = scroller.current;

    if (element !== null) {
      lastScrollTop.current = element.scrollHeight;
      element.scrollTo({ top: element.scrollHeight, behavior: "smooth" });
    }
  };

  const onFocusChange = (next: boolean) => {
    setFocused(next);

    if (next) {
      setComposerOpen(true);

      return;
    }

    // Empty and unfocused folds back into the write button.
    if (text === "" && !busy) setComposerOpen(false);
  };

  // Editing puts the queued message's words in the composer; cancelling puts the old draft back.
  function beginQueuedEdit(message: PanelQueuedMessage) {
    // An open question holds the composer, as it does in T3, so the edit would happen out of sight.
    if (pending.questions.length > 0) return;

    queuedEdit.begin(message, text);
    setComposerOpen(true);
    composer.current?.edit(message.text);
  }

  function cancelQueuedEdit() {
    const current = queuedEdit.edit;

    queuedEdit.clear();

    if (current !== null) composer.current?.edit(current.restoreText);
  }

  async function saveQueuedEdit(value: string, attachments: PanelAttachment[]): Promise<PanelReply> {
    const editing = queuedEdit.edit;

    if (editing === null) return { ok: false, error: "No queued message is being edited" };
    const message = view?.queued.find((candidate) => candidate.runId === editing.runId);

    const edit: Extract<PanelThreadCommand, { type: "editQueued" }> = {
      type: "editQueued",
      runId: editing.runId,
      text: value,
      // T3 replaces a queued message's attachments on edit, so its own ride along with the new ones.
      attachments: [...(message?.attachments ?? []), ...attachments],
    };

    // Its composer context rides along unchanged, or an edit would drop the message's `@`-mentions.
    if (message?.context !== undefined) edit.context = message.context;
    const save = await window.overlay.panel(edit);

    // Main re-reads the projection; a failed save leaves the edit open with the user's words in it.
    if (save.ok) queuedEdit.clear();

    return save.ok ? { ok: true } : { ok: false, error: save.error };
  }

  async function cancelQueued(message: PanelQueuedMessage): Promise<string | null> {
    const cancelled = await window.overlay.panel({ type: "cancelQueued", runId: message.runId });

    if (!cancelled.ok) return cancelled.error;

    // The message the composer was rewriting is gone; the words in the box stay for a new message.
    if (queuedEdit.edit?.runId === message.runId) queuedEdit.clear();

    return null;
  }

  return (
    <div
      className={`group/chat relative flex min-h-0 flex-col ${entrance} ${outlineClass(settings.textOutline)} ${canCompose && !folded ? "pb-2" : ""}`}
      // SAFETY: React passes custom properties through untouched; the CSS reads them as numbers and
      // percentages, and the style's other keys are the panel's placement from App.tsx.
      style={
        {
          ...style,
          ...chatStyle,
          visibility: visible ? "visible" : "hidden",
          "--t3-chat-opacity": `${Math.round(state.opacity * 100)}%`,
          "--t3-bubble-opacity": `${Math.round(settings.bubbles * 100)}%`,
        } as CSSProperties
      }
    >
      {!titleInCard && <TitleRow title={title} target={thread} machine={machine} />}

      <div className="relative flex min-h-0 flex-1">
        <div ref={scroller} onScroll={onScroll} className={historyClass} style={{ direction: side === "left" ? "rtl" : "ltr" }}>
          {/* The inner lane flips back to LTR, and its tail leaves room for the composer's overlap. */}
          <div style={{ direction: "ltr" }} className="px-3 pt-3">
            {draftOpen ? (
              <DraftHint draft={draft} />
            ) : view !== null ? (
              <Timeline
                view={view}
                pending={pending}
                stop={runStop}
                connection={panel.connection}
                forceStopNotice={stopNotice.notice}
                editingRunId={queuedEdit.edit?.runId ?? null}
                onForceStopResult={stopNotice.show}
                onEditQueued={beginQueuedEdit}
                onCancelEditQueued={cancelQueuedEdit}
                onCancelQueued={cancelQueued}
                onLink={(url) => window.overlay.openLink(url)}
                onOpenInT3={openInT3}
                onImageOpen={imagePreview.open}
              />
            ) : panel.status === "ended" ? (
              <PlaceholderCard
                title="This thread is closed here"
                text={panel.reason ?? "The connection to T3 stopped."}
                target={thread}
              />
            ) : state.t3 === "offline" ? (
              <PlaceholderCard
                title="T3 Code is not running"
                text="Start T3 Code, and the panel reconnects on its own."
                target={thread}
              />
            ) : (
              <p className="py-2 text-center text-sm text-t3-muted">Loading the thread…</p>
            )}
          </div>
          <div aria-hidden style={{ height: canCompose && !folded ? "28px" : "12px" }} />
        </div>

        {reconnecting && (
          <div className="pointer-events-none absolute top-2 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full t3-dropdown-glass px-2.5 py-1 text-xs text-t3-muted shadow-sm">
            <ConnectionStatusDot />
            Reconnecting…
          </div>
        )}

        {showToEnd && (
          <button
            type="button"
            onClick={scrollToEnd}
            className="absolute bottom-3 left-1/2 z-10 inline-flex h-6 -translate-x-1/2 items-center gap-1.5 rounded-full t3-dropdown-glass px-2.5 text-xs text-t3-fg shadow-sm"
          >
            <ArrowDown className="size-3.5" />
            Scroll to end
          </button>
        )}
      </div>

      {canCompose && (
        <Composer
          side={side}
          running={draftOpen ? null : running}
          context={
            draftOpen ? (
              <div className="flex min-w-0 items-center">
                {draftMachines.length > 1 && (
                  <MachinePicker machines={draftMachines} current={draft.machine} onSelect={draft.selectMachine} />
                )}
                <ProjectPicker projects={draft.info?.projects ?? []} current={draft.project} onSelect={draft.selectProject} />
              </div>
            ) : (
              contextLabel
            )
          }
          statusLabel={statusLabel}
          title={titleInCard ? title : null}
          threadKey={draftOpen ? `${NEW_THREAD}:${draft.machine ?? "local"}` : targetKey}
          attachmentUploads={remoteDraft ? null : draftOpen ? (draft.info?.attachmentUploads ?? null) : (view?.attachmentUploads ?? null)}
          voiceTranscription={draftOpen ? draft.info?.voiceTranscription === true : view?.voiceTranscription === true}
          modelSelection={draftOpen ? draft.model : (view?.thread.modelSelection ?? null)}
          modelTraits={draftOpen ? true : (view?.modelTraits ?? false)}
          runtimeMode={draftOpen ? draft.runtimeMode : (view?.thread.runtimeMode ?? null)}
          interactionMode={draftOpen ? draft.interactionMode : (view?.thread.interactionMode ?? null)}
          projectId={draftOpen ? (draft.project?.projectId ?? null) : (view?.thread.projectId ?? null)}
          composerMenus={draftOpen ? !remoteDraft : (view?.composerMenus ?? false)}
          environmentId={draftOpen ? draft.machine : null}
          onPickModel={draftOpen ? draft.selectModel : undefined}
          onPickModelOptions={draftOpen ? draft.selectModelOptions : undefined}
          onPickRuntimeMode={draftOpen ? draft.selectRuntimeMode : undefined}
          onSetPlanMode={draftOpen ? draft.setPlanMode : undefined}
          onSend={draftOpen ? draft.create : sendMessage}
          editingQueued={queuedEdit.edit !== null}
          onSaveQueuedEdit={saveQueuedEdit}
          folded={folded}
          onTextChange={setText}
          onFocusChange={onFocusChange}
          onBusyChange={setBusy}
          onUnfold={() => {
            setComposerOpen(true);
            composer.current?.focus();
          }}
          onSent={() => window.overlay.sent()}
          onOpenInT3={openInT3}
          handle={composer}
        />
      )}

      <ImagePreview image={imagePreview.image} onClose={imagePreview.close} />

      <div
        className={`absolute bottom-0 size-4 ${corner}`}
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          window.overlay.dragStart("resize");
          window.addEventListener("mouseup", () => window.overlay.dragEnd(), { once: true });
        }}
      >
        <ResizeGrip />
      </div>
    </div>
  );
}

/** T3's connection dot (apps/web ConnectionStatusDot), amber with a ping halo while it reconnects. */
function ConnectionStatusDot() {
  return (
    <span className="relative inline-flex size-3 shrink-0 items-center justify-center" aria-hidden>
      <span className="absolute inline-flex h-full w-full rounded-full bg-amber-400/60 motion-safe:animate-ping" />
      <span className="relative inline-flex size-2 rounded-full bg-amber-400" />
    </span>
  );
}

/**
 * Two diagonal strokes in the bottom-right corner; the corner mirrors them on the left. White with a dark
 * outline, so they read over any game scenery when the chat background is fully transparent.
 */
function ResizeGrip() {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      className="size-full text-white opacity-0 drop-shadow-[0_0_1px_rgb(0_0_0/0.9)] transition-opacity duration-150 group-hover/chat:opacity-80"
    >
      <path d="M13 5 5 13M13 9.5 9.5 13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" fill="none" />
    </svg>
  );
}

/** WoW-style text outline classes; main/store.ts parses the saved value into one of the three. */
function outlineClass(outline: OverlaySettings["textOutline"]): string {
  return outline === "off" ? "" : `text-outline-${outline}`;
}

function TitleRow({ title, target, machine }: { title: string; target: ThreadRef | null; machine: string | null }) {
  return (
    <div
      className="flex h-[34px] shrink-0 items-center gap-2 truncate rounded-t-[12px] border border-b-0 border-[var(--t3-chat-border)] bg-[var(--t3-chat-bg)] pr-1.5 pl-3 text-sm font-medium text-t3-fg/90"
    >
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {machine !== null && <span className="max-w-[45%] shrink-0 truncate text-xs font-normal text-t3-muted">{machine}</span>}
      {target !== null && <OpenInT3 target={target} />}
    </div>
  );
}

/** Hands the thread to T3 Code, which registers the `t3code://` scheme and routes it. */
function OpenInT3({ target }: { target: ThreadRef }) {
  return (
    <button
      type="button"
      title="Open in T3"
      aria-label="Open in T3"
      onClick={() => window.overlay.openInT3(target)}
      className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium text-t3-muted transition-colors hover:bg-t3-accent hover:text-t3-fg"
    >
      <ExternalLink className="size-3.5" />
      Open in T3
    </button>
  );
}

/**
 * The empty-state card, shaped like T3's empty slot. Its surface follows the bubble slider, so turning
 * bubbles off leaves the words on the chat background.
 */
const emptyCard =
  "flex flex-col items-center gap-1.5 rounded-xl border border-[var(--t3-chat-border)] bg-[color-mix(in_srgb,var(--t3-popover)_var(--t3-bubble-opacity),transparent)] px-5 py-6 text-center";

function PlaceholderCard({ title, text, target }: { title: string; text: string; target: ThreadRef | null }) {
  return (
    <div className={emptyCard}>
      <p className="text-base font-semibold text-t3-fg">{title}</p>
      <p className="text-sm text-t3-muted">{text}</p>
      {target !== null && (
        <div className="mt-2">
          <OpenInT3 target={target} />
        </div>
      )}
    </div>
  );
}

/** What the draft's empty history says: why it has no projects, or that sending starts the thread. */
function DraftHint({ draft }: { draft: NewThreadDraft }) {
  if (draft.error !== null) {
    return (
      <div className={emptyCard}>
        <p className="text-base font-semibold text-t3-fg">Couldn't load projects</p>
        <p className="text-sm whitespace-pre-wrap text-t3-muted">{draft.error}</p>
        <button
          type="button"
          onClick={draft.retry}
          className="mt-2 inline-flex h-6 items-center rounded-md px-2 text-xs font-medium text-t3-fg transition-colors hover:bg-t3-accent"
        >
          Try again
        </button>
      </div>
    );
  }

  if (draft.info === null) return <p className="py-2 text-center text-sm text-t3-muted">Loading projects…</p>;

  if (draft.info.projects.length === 0) {
    return (
      <div className={emptyCard}>
        <p className="text-base font-semibold text-t3-fg">No projects yet</p>
        <p className="text-sm text-t3-muted">T3 has no projects to start a thread in.</p>
      </div>
    );
  }

  return (
    <div className={emptyCard}>
      <p className="text-base font-semibold text-t3-fg">New thread</p>
      <p className="text-sm text-t3-muted">Send a message to start the thread.</p>
    </div>
  );
}

/** The open thread's send: a message into it, queued behind its run when one is active. */
function sendMessage(text: string, attachments: PanelAttachment[], queue: boolean) {
  return window.overlay.panel({ type: "send", text, attachments, queue });
}

function knownThread(state: OverlayState, target: ThreadRef | null): SidebarThread | undefined {
  if (target === null) return undefined;

  return [...state.threads, ...state.working].find(
    (thread) => thread.environmentId === target.environmentId && thread.threadId === target.threadId,
  );
}
