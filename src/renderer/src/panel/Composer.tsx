import { Check, ExternalLink, FileText, ListChecks, ListPlus, LoaderCircle, Mic, Paperclip, PenLine, X } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type RefObject } from "react";
import { formatAttachmentSize } from "../../../shared/attachments";
import type {
  PanelAttachment,
  PanelAttachmentReply,
  PanelAttachmentUploads,
  PanelCreateReply,
  PanelModelOption,
  PanelModelSelection,
  PanelReply,
  PanelRun,
} from "../../../shared/panel";
import { findModel } from "./modelTraits";
import { ComposerMenu } from "./ComposerMenu";
import { applyComposerSuggestion, clearComposerTrigger } from "./composerTrigger";
import { ModelPicker } from "./ModelPicker";
import { RuntimeModePicker } from "./RuntimeModePicker";
import { useComposerAttachments } from "./useComposerAttachments";
import { useComposerMenu, type ComposerMenuItem } from "./useComposerMenu";
import { useModelCatalog } from "./useModelCatalog";
import { usePendingCaret } from "./usePendingCaret";
import { useVoiceInput, type VoiceInput, type VoicePhase } from "./useVoiceInput";

/** T3's keyboard focus ring on the composer's ghost controls. */
const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70";

/** The same ring on a primary-filled button, drawn in the foreground so it shows against the fill. */
const FOCUS_RING_ON_FILL = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-t3-fg/70";

// The panel's composer: plain text, attachments, dictation, Enter sends, Stop while a turn runs. Enter
// queues behind the active run instead of starting one; T3 draws the queued message until it starts.
// The new-thread draft draws the same card, and its send starts the thread instead of joining one.
// The card follows T3's composer surface (apps/web/src/components/chat/ComposerSurface.tsx): its footer
// holds the model with its options and plan mode, and the strip under it the thread's context and
// permission mode. Typing `/` or `@` opens T3's own command and file menus as a drawer above the card.

export interface ComposerHandle {
  focus(): void;
  /** Puts an existing message's text in the box, for editing a queued message. */
  edit(text: string): void;
}

interface ComposerProps {
  side: "left" | "right";
  running: PanelRun | null;
  /** The thread's project and machine, on the strip under the card; the draft puts its pickers there. */
  context: ReactNode;
  /** "Working", "Waiting for you", or empty. */
  statusLabel: string;
  /** Drawn inside the card when the title-in-composer setting is on. */
  title: string | null;
  /** The open thread, so an attachment never travels to the next one. */
  threadKey: string;
  /** The server's upload capability; null hides the attach control. */
  attachmentUploads: PanelAttachmentUploads | null;
  /** The server transcribes speech itself; false hides the mic. */
  voiceTranscription: boolean;
  /** The thread's model; null hides the model control. */
  modelSelection: PanelModelSelection | null;
  /** Whether the model's options are offered; another machine's thread cannot take them. */
  modelTraits: boolean;
  /** The thread's permission mode; null hides the mode control. */
  runtimeMode: string | null;
  /** "default" or "plan"; null hides the plan toggle. */
  interactionMode: string | null;
  /** The project whose files `@` searches, and whose own skills the provider scan adds; null hides the file menu. */
  projectId: string | null;
  /** Whether `/` and `@` open T3's menus; another machine's thread offers neither. */
  composerMenus: boolean;
  /** The other machine a draft starts its thread on, whose models the picker lists; null for this PC. */
  environmentId?: string | null;
  /** The draft picks the model its new thread starts on; an open thread switches through main. */
  onPickModel?: (selection: PanelModelSelection) => void;
  /** The draft keeps the model's options for the thread it creates; an open thread writes through main. */
  onPickModelOptions?: (options: PanelModelOption[]) => void;
  /** The draft keeps the permission mode for the thread it creates; an open thread writes through main. */
  onPickRuntimeMode?: (mode: string) => void;
  /** The draft keeps plan mode for the thread it creates; an open thread writes through main. */
  onSetPlanMode?: (plan: boolean) => void;
  /** Sends the message into the open thread, or starts the draft's thread with it. */
  onSend(text: string, attachments: PanelAttachment[], queue: boolean): Promise<PanelReply | PanelAttachmentReply | PanelCreateReply>;
  /** The queued message this box is editing; its save replaces send and queue. */
  editingQueued: boolean;
  /** Saves the edited text into the queued message, with its existing and new attachments. */
  onSaveQueuedEdit?: (text: string, attachments: PanelAttachment[]) => Promise<PanelReply | PanelAttachmentReply>;
  folded: boolean;
  onTextChange(text: string): void;
  onFocusChange(focused: boolean): void;
  onBusyChange(busy: boolean): void;
  onUnfold(): void;
  onSent(): void;
  /** Set for a thread on another machine, whose refusals only T3 can get past. */
  onOpenInT3: (() => void) | null;
  handle: RefObject<ComposerHandle | null>;
}

export function Composer(props: ComposerProps) {
  const [text, setText] = useState("");
  const [caret, setCaret] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ error: string; grant: boolean } | null>(null);
  /** The thread whose model picker or file drag highlight is active; switching threads clears both. */
  const [pickerThread, setPickerThread] = useState<string | null>(null);
  const [dragThread, setDragThread] = useState<string | null>(null);
  const modelPickerOpen = pickerThread === props.threadKey;
  const dragOver = dragThread === props.threadKey;
  const setModelPickerOpen = (open: boolean) => setPickerThread(open ? props.threadKey : null);
  const setDragOver = (active: boolean) => setDragThread(active ? props.threadKey : null);
  const dragDepth = useRef(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const wantFocus = useRef(false);
  const textRef = useRef("");
  textRef.current = text;
  const placeCaret = usePendingCaret(text, textarea);

  const notify = useRef(props);
  notify.current = props;

  // The panel keeps the composer unfolded while either kind of draft is on its way somewhere.
  const attachmentsBusy = useRef(false);
  const voicePhase = useRef<VoicePhase>("idle");
  const reportBusy = () => notify.current.onBusyChange(attachmentsBusy.current || voicePhase.current !== "idle");

  const draft = useComposerAttachments({
    threadKey: props.threadKey,
    capability: props.attachmentUploads,
    active: sending,
    onError: setError,
    onBusy: (busy) => {
      attachmentsBusy.current = busy;
      reportBusy();
    },
  });

  const voice = useVoiceInput({
    threadKey: props.threadKey,
    enabled: props.voiceTranscription,
    onTranscript: insertTranscript,
    onError: setError,
    onPhase: (phase) => {
      voicePhase.current = phase;
      reportBusy();
    },
  });

  const attachments = draft.attachments;
  const attachable = props.attachmentUploads !== null;
  const uploading = attachments.some((attachment) => attachment.status !== "ready");

  // The catalog is read once for the whole footer: the model list, the model's options, the provider's
  // permission modes, plan toggle, commands and skills all come from it.
  const catalog = useModelCatalog(props.threadKey, props.projectId, props.environmentId ?? null);
  const named = props.modelSelection === null ? null : findModel(catalog.providers, props.modelSelection);
  const planAllowed = props.interactionMode !== null && named?.provider.showInteractionModeToggle !== false;
  const planOn = props.interactionMode === "plan";

  // T3's two autocomplete menus, read from the token at the caret.
  const menu = useComposerMenu({
    enabled: props.composerMenus,
    text,
    caret,
    projectId: props.projectId,
    provider: named?.provider ?? null,
  });

  /** T3's plan toggle (apps/mobile/src/state/thread-outbox-model.ts, resolveProviderInteractionMode). */
  async function togglePlan() {
    const next = planOn ? "default" : "plan";

    if (props.onSetPlanMode !== undefined) {
      props.onSetPlanMode(next === "plan");

      return;
    }

    setError(null);
    const reply = await window.overlay.panel({ type: "setInteractionMode", interactionMode: next });

    if (!reply.ok) setError(reply.error);
  }

  const setDraftText = (value: string) => {
    textRef.current = value;
    setText(value);
    props.onTextChange(value);
  };

  /** Applies a menu pick to the box: T3 inserts the text at the trigger and leaves the caret after it. */
  function pickSuggestion(item: ComposerMenuItem) {
    const trigger = menu.trigger;

    if (trigger === null) return;

    // T3's `/model` clears the trigger and opens the model list instead of sending a command.
    if (item.opensModelPicker) {
      const cleared = clearComposerTrigger(textRef.current, trigger);

      setDraftText(cleared.text);
      setCaret(cleared.caret);
      placeCaret(cleared.caret);
      catalog.reportError(null);
      setModelPickerOpen(true);

      return;
    }

    if (item.insertion === null) return;

    const next = applyComposerSuggestion(textRef.current, trigger, item.insertion);

    setDraftText(next.text);
    setCaret(next.caret);
    placeCaret(next.caret);
  }

  /** Puts a transcript where the caret was, with a space where words would otherwise run together. */
  function insertTranscript(transcript: string) {
    const element = textarea.current;
    const value = textRef.current;
    const start = element?.selectionStart ?? value.length;
    const end = element?.selectionEnd ?? value.length;
    const left = value.slice(0, start);
    const right = value.slice(end);
    const insert = `${left !== "" && !/\s$/.test(left) ? " " : ""}${transcript}${right !== "" && !/^\s/.test(right) ? " " : ""}`;

    setDraftText(left + insert + right);
    setCaret(start + insert.length);
    placeCaret(start + insert.length);
  }

  // The fold and the focus hotkey live in Panel; the textarea keeps the actual caret.
  useImperativeHandle(props.handle, () => ({
    focus() {
      wantFocus.current = true;
      textarea.current?.focus();
      const end = textRef.current.length;
      textarea.current?.setSelectionRange(end, end);
    },
    edit(value) {
      wantFocus.current = true;
      setDraftText(value);
      setCaret(value.length);
      placeCaret(value.length);
    },
  }));

  useEffect(() => {
    if (props.folded || !wantFocus.current) return;
    wantFocus.current = false;
    textarea.current?.focus();
  }, [props.folded]);

  // Auto-grow up to eight lines, then scroll.
  useEffect(() => {
    const element = textarea.current;

    if (element === null) return;
    element.style.height = "auto";
    const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight) || 20;
    element.style.height = `${Math.min(element.scrollHeight, lineHeight * 8)}px`;
  }, [text]);

  async function submit() {
    const value = textRef.current.trim();

    const uploaded = attachments.flatMap((attachment): PanelAttachment[] =>
      attachment.id === null || attachment.status !== "ready"
        ? []
        : [
            {
              id: attachment.id,
              type: attachment.type,
              name: attachment.name,
              mimeType: attachment.mimeType,
              sizeBytes: attachment.sizeBytes,
            },
          ],
    );

    if (sending || (value === "" && uploaded.length === 0) || uploaded.length !== attachments.length) return;
    setSending(true);
    setError(null);
    setRefusal(null);

    // The send owns these uploads before it leaves: a thread switch while it is in flight must not
    // delete what the message is about to reference. A failure puts them back in the draft's hands.
    const claimed = draft.markSent();

    // T3 clears the box as it dispatches; a failure puts the draft back.
    const snapshot = textRef.current;
    setDraftText("");

    let reply: PanelAttachmentReply | PanelReply;

    try {
      reply =
        props.editingQueued && props.onSaveQueuedEdit !== undefined
          ? await props.onSaveQueuedEdit(value, uploaded)
          : await props.onSend(value, uploaded, props.running !== null);
    } catch (sendError) {
      reply = { ok: false as const, error: sendError instanceof Error ? sendError.message : String(sendError) };
    }

    setSending(false);

    if (!reply.ok) {
      draft.unmarkSent(claimed);

      // A remote action T3 turned down is answered in T3, so the card carries T3's own message.
      if (reply.refusal === true && props.onOpenInT3 !== null) setRefusal({ error: reply.error, grant: reply.grant === true });
      else setError(reply.error);
      setDraftText(snapshot);

      return;
    }

    draft.clear();
    // An edit stays in the panel; only a sent message can close it.

    if (!props.editingQueued) props.onSent();
    textarea.current?.focus();
  }

  if (props.folded) {
    return (
      <button
        type="button"
        title="Write"
        onClick={props.onUnfold}
        className={`mt-1.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--t3-primary)] text-white shadow-[inset_0_1px_#ffffff29,0_1px_2px_0_color-mix(in_oklab,var(--t3-primary)_24%,transparent)] transition-colors hover:bg-[color-mix(in_srgb,var(--t3-primary)_90%,#000)] ${FOCUS_RING_ON_FILL} ${
          props.side === "left" ? "self-start" : "self-end"
        }`}
      >
        <PenLine size={14} />
      </button>
    );
  }

  const dictating = voice.phase !== "idle";
  const imageAttachments = attachments.filter((attachment) => attachment.preview !== null);
  const fileAttachments = attachments.filter((attachment) => attachment.preview === null);

  return (
    <div
      className="@container/composer-surface relative -mt-4 flex shrink-0 flex-col"
      onFocus={() => props.onFocusChange(true)}
      onBlur={(event) => {
        const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;

        if (!event.currentTarget.contains(next)) props.onFocusChange(false);
      }}
      onDragEnter={(event) => {
        if (!attachable || !event.dataTransfer.types.includes("Files")) return;
        dragDepth.current = dragOver ? dragDepth.current + 1 : 1;
        setDragOver(true);
      }}
      onDragLeave={() => {
        if (dragDepth.current === 0) return;
        dragDepth.current -= 1;

        if (dragDepth.current === 0) setDragOver(false);
      }}
      onDragOver={(event) => {
        if (!attachable) return;
        event.preventDefault();
      }}
      onDrop={(event) => {
        dragDepth.current = 0;
        setDragOver(false);

        if (!attachable) return;
        event.preventDefault();
        draft.addFiles(Array.from(event.dataTransfer.files));
      }}
    >
      <div className="relative">
        {menu.kind !== null && <ComposerMenu menu={menu} onPick={pickSuggestion} />}

        <div
          className={`relative z-10 w-full rounded-2xl p-px shadow-[var(--t3-shadow-composer)] before:pointer-events-none before:transition-[background-color] before:duration-200 before:absolute before:inset-0 before:-z-1 before:rounded-[inherit] before:backdrop-blur-[var(--t3-glass-blur)] before:backdrop-saturate-[var(--t3-glass-saturation)] after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border after:border-[var(--t3-composer-outline)] after:shadow-[inset_0_1px_var(--t3-composer-highlight)] ${
            dragOver
              ? "ring-1 ring-[var(--t3-primary)]/70 ring-inset before:bg-t3-accent/45"
              : "before:bg-[color-mix(in_srgb,var(--t3-surface-raised)_88%,transparent)]"
          }`}
        >
        {props.title !== null && <p className="truncate px-4 pt-3 text-xs font-semibold text-t3-fg">{props.title}</p>}

        <div className="relative px-4 pt-3.5 pb-2">
          {imageAttachments.length > 0 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {imageAttachments.map((attachment) => (
                <div
                  key={attachment.key}
                  className="relative size-16 shrink-0 overflow-hidden rounded-lg border border-[var(--t3-border)] bg-[var(--t3-background)]"
                >
                  <img src={attachment.preview ?? undefined} alt={attachment.name} className="size-full object-cover" />
                  {attachment.status !== "ready" && (
                    <span
                      className={`absolute inset-x-0 bottom-0 bg-black/65 px-1 text-center text-[10px] leading-4 ${
                        attachment.status === "failed" ? "text-[var(--t3-error-foreground)]" : "text-white"
                      }`}
                    >
                      {attachment.status === "failed" ? "Failed" : "Uploading"}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={`Remove ${attachment.name}`}
                    title={`Remove ${attachment.name}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => draft.remove(attachment)}
                    className="absolute top-1 right-1 flex size-5 items-center justify-center rounded-md bg-black/65 text-white ring-1 ring-white/20 transition-colors hover:bg-black/80"
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {fileAttachments.length > 0 && (
            <div className="mb-3 flex flex-col gap-1">
              {fileAttachments.map((attachment) => (
                <div key={attachment.key} className="flex min-w-0 items-center gap-2 py-1 text-sm text-t3-fg">
                  <FileText size={16} className="shrink-0 text-t3-muted" />
                  <span className="min-w-0 flex-1 truncate" title={attachment.name}>
                    {attachment.name}
                  </span>
                  <span className={`shrink-0 text-xs ${attachment.status === "failed" ? "text-[var(--t3-error-foreground)]" : "text-t3-muted"}`}>
                    {attachment.status === "uploading"
                      ? "Uploading…"
                      : attachment.status === "failed"
                        ? "Failed"
                        : formatAttachmentSize(attachment.sizeBytes)}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${attachment.name}`}
                    title={`Remove ${attachment.name}`}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => draft.remove(attachment)}
                    className="flex size-6 shrink-0 items-center justify-center rounded-md text-t3-muted transition-colors hover:bg-t3-accent hover:text-t3-fg"
                  >
                    <X size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textarea}
            rows={1}
            value={text}
            onChange={(event) => {
              const value = event.target.value;

              setDraftText(value);
              setCaret(event.target.selectionStart ?? value.length);
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart ?? textRef.current.length)}
            onClick={(event) => setCaret(event.currentTarget.selectionStart ?? textRef.current.length)}
            onKeyUp={(event) => setCaret(event.currentTarget.selectionStart ?? textRef.current.length)}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);

              // An image paste attaches the image; a file with text keeps the text as text, as T3 does.
              if (!attachable || files.length === 0) return;

              if (!files.some((file) => file.type.startsWith("image/")) && event.clipboardData.getData("text/plain") !== "") return;
              event.preventDefault();
              draft.addFiles(files);
            }}
            onKeyDown={(event) => {
              // An IME's Enter confirms the candidate, not the message.
              if (event.nativeEvent.isComposing) return;

              // An open menu takes the keys it needs: arrows move its highlight while it lists rows, Enter
              // or Tab picks the highlighted row, and Escape closes it alone rather than the panel behind it.
              // With nothing highlighted, Enter and Tab fall through to the send below.
              if (menu.kind !== null) {
                if ((event.key === "ArrowDown" || event.key === "ArrowUp") && menu.items.length > 0) {
                  event.preventDefault();
                  menu.move(event.key === "ArrowDown" ? 1 : -1);

                  return;
                }

                if (event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) {
                  const item = menu.chosen();

                  if (item !== null) {
                    event.preventDefault();
                    pickSuggestion(item);

                    return;
                  }
                }

                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  menu.dismiss();

                  return;
                }
              }

              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={
              props.editingQueued
                ? "Edit the queued message"
                : props.running !== null
                  ? "Queue a message"
                  : props.composerMenus
                    ? "Ask anything. @ files, $ skills, / commands"
                    : "Ask anything"
            }
            className="block w-full max-h-40 min-h-[22px] resize-none bg-transparent text-[length:var(--t3-font-size-prompt)] leading-relaxed text-t3-fg outline-none select-text placeholder:text-[color-mix(in_srgb,var(--t3-muted-foreground)_65%,transparent)]"
          />
        </div>

        {refusal !== null && (
          <div className="mx-4 mb-2 rounded-lg border border-[var(--t3-border)] bg-[var(--t3-code-background)] p-2">
            <p className="text-[11px] leading-relaxed text-t3-muted">T3 Code did not take this from the overlay.</p>
            <p className="mt-0.5 text-[12px] leading-relaxed whitespace-pre-wrap text-t3-fg">{refusal.error}</p>
            {refusal.grant && (
              <p className="mt-0.5 text-[11px] leading-relaxed text-t3-muted">Grant remote control from the tray to allow this from the overlay.</p>
            )}
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => props.onOpenInT3?.()}
              className="mt-1.5 flex items-center gap-1 rounded-md text-[11px] font-medium text-t3-muted transition-colors hover:text-t3-fg"
            >
              <ExternalLink size={11} />
              Open in T3
            </button>
          </div>
        )}

        {error !== null && <p className="px-4 pb-2 text-xs whitespace-pre-wrap text-[var(--t3-error-foreground)]">{error}</p>}

        <div className="flex min-w-0 flex-nowrap items-center overflow-visible px-2 pb-2">
          {attachable && !dictating && (
            <div className="me-2">
              <input
                ref={picker}
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? []);
                  event.currentTarget.value = "";
                  draft.addFiles(files);
                }}
              />
              <button
                type="button"
                title="Attach files"
                aria-label="Attach files"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => picker.current?.click()}
                className={`flex size-7 shrink-0 items-center justify-center rounded-[var(--t3-control-radius)] text-t3-muted transition-colors hover:bg-t3-accent hover:text-t3-fg active:scale-[0.97] ${FOCUS_RING}`}
              >
                <Paperclip size={16} className="translate-y-px" />
              </button>
            </div>
          )}
          <div className="flex min-w-0 flex-1 flex-nowrap items-center justify-end gap-2">
            <div className={`relative flex min-w-0 flex-1 items-center justify-end gap-0.5 ${dictating ? "hidden" : ""}`}>
              {props.modelSelection !== null && (
                <ModelPicker
                  key={props.threadKey}
                  catalog={catalog}
                  current={props.modelSelection}
                  traits={props.modelTraits}
                  open={modelPickerOpen}
                  onOpenChange={(open) => {
                    setModelPickerOpen(open);

                    // The picker's search had the keys; the box takes them back.
                    if (!open) textarea.current?.focus();
                  }}
                  onPick={props.onPickModel}
                  onPickOptions={props.onPickModelOptions}
                />
              )}
              {planAllowed && (
                <button
                  type="button"
                  title={planOn ? "Plan mode: on" : "Plan mode: off"}
                  aria-label={planOn ? "Turn plan mode off" : "Turn plan mode on"}
                  aria-pressed={planOn}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void togglePlan()}
                  className={`flex h-7 shrink-0 items-center gap-1 rounded-[var(--t3-control-radius)] px-1.5 text-xs font-medium text-[color-mix(in_srgb,var(--t3-foreground)_80%,transparent)] transition-colors hover:bg-t3-accent hover:text-t3-fg active:scale-[0.97] aria-pressed:bg-t3-accent aria-pressed:text-t3-fg ${FOCUS_RING}`}
                >
                  <ListChecks size={14} />
                  Plan
                </button>
              )}
            </div>
            <div className={`flex min-w-0 items-center justify-end gap-1.5 ${dictating ? "flex-1" : "shrink-0"}`}>
              {dictating ? (
                <VoicePill voice={voice} />
              ) : (
                props.voiceTranscription && (
                  <button
                    type="button"
                    title="Start voice input"
                    aria-label="Start voice input"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={voice.toggle}
                    className={`flex size-7 shrink-0 items-center justify-center rounded-[var(--t3-control-radius)] text-t3-muted transition-colors hover:bg-t3-accent hover:text-t3-fg active:scale-[0.97] ${FOCUS_RING}`}
                  >
                    <Mic size={16} />
                  </button>
                )
              )}
              {props.running !== null && (
                <button
                  type="button"
                  title="Stop"
                  aria-label="Stop generation"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    void window.overlay.panel({ type: "stop" });
                    textarea.current?.focus();
                  }}
                  className={`flex size-8 shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--t3-error-foreground)_90%,transparent)] text-white shadow-[var(--t3-inset-highlight),0_1px_2px_0_color-mix(in_srgb,var(--t3-error-foreground)_24%,transparent)] transition-colors duration-150 hover:bg-[var(--t3-error-foreground)] active:shadow-[var(--t3-inset-pressed)] ${FOCUS_RING_ON_FILL}`}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden>
                    <rect x="2" y="2" width="8" height="8" rx="1.5" />
                  </svg>
                </button>
              )}
              <button
                type="button"
                title={
                  uploading ? "Waiting for the upload" : props.editingQueued ? "Update queued message" : props.running === null ? "Send" : "Queue message"
                }
                aria-label={props.editingQueued ? "Update queued message" : props.running === null ? "Send" : "Queue message"}
                aria-busy={sending || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void submit()}
                disabled={sending || uploading || (text.trim() === "" && attachments.length === 0)}
                className={`flex size-8 shrink-0 items-center justify-center rounded-full bg-[var(--t3-primary)] text-white transition-all duration-150 hover:scale-105 hover:bg-[color-mix(in_srgb,var(--t3-primary)_90%,#000)] enabled:shadow-[var(--t3-inset-highlight),0_1px_2px_0_color-mix(in_srgb,var(--t3-primary)_24%,transparent)] active:shadow-[var(--t3-inset-pressed)] disabled:pointer-events-none disabled:bg-[color-mix(in_srgb,var(--t3-foreground)_12%,transparent)] disabled:text-t3-muted disabled:shadow-none ${FOCUS_RING_ON_FILL}`}
              >
                {sending ? (
                  <LoaderCircle size={16} className="animate-spin" />
                ) : props.editingQueued ? (
                  <Check size={16} />
                ) : props.running !== null ? (
                  <ListPlus size={16} />
                ) : (
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                    <path d="M7 11.5V2.5M7 2.5L3 6.5M7 2.5L11 6.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            </div>
          </div>
        </div>
        </div>
      </div>

      <div className={`relative flex w-full min-w-0 items-center gap-1.5 px-2 pt-1.5 text-xs font-normal text-t3-muted ${props.side === "left" ? "pe-5" : "ps-5"}`}>
        <span className="flex min-w-0 items-center truncate">{props.context}</span>
        <span className="ms-auto flex shrink-0 items-center gap-1.5">
          {props.statusLabel !== "" && <span>{props.statusLabel}</span>}
          {props.runtimeMode !== null && named !== null && (
            <RuntimeModePicker
              current={props.runtimeMode}
              supported={named.provider.supportedRuntimeModes}
              policy={catalog.policy}
              onPick={props.onPickRuntimeMode}
            />
          )}
        </span>
      </div>
    </div>
  );
}

/**
 * T3's dictation capsule (apps/web/src/components/chat/ComposerSpeechButton.tsx, VoiceInputPill.tsx):
 * cancel, then the timer and the microphone's waveform while it records, then finish.
 */
function VoicePill({ voice }: { voice: VoiceInput }) {
  const recording = voice.phase === "recording";
  const starting = voice.phase === "preparing";

  return (
    <div className="flex h-8 max-w-fit min-w-0 flex-1 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--t3-foreground)_4%,transparent)] p-0.5 ring-1 ring-[var(--t3-border)] ring-inset">
      <button
        type="button"
        title="Cancel voice input"
        aria-label="Cancel voice input"
        onMouseDown={(event) => event.preventDefault()}
        onClick={voice.cancel}
        className={`flex size-7 shrink-0 items-center justify-center rounded-full text-t3-muted transition-colors hover:bg-t3-accent hover:text-t3-fg ${FOCUS_RING}`}
      >
        <X size={16} />
      </button>
      <div
        role="status"
        aria-label={starting ? "Starting…" : recording ? "Recording" : "Transcribing…"}
        className={`flex min-w-0 flex-1 items-center gap-2 overflow-hidden ${recording || starting ? "" : "pe-2.5"}`}
      >
        {recording || starting ? (
          <>
            <span aria-hidden className={`size-2 shrink-0 rounded-full ${starting ? "bg-[color-mix(in_srgb,var(--t3-muted-foreground)_40%,transparent)]" : "bg-[var(--t3-error-foreground)]"}`} />
            <span className="shrink-0 text-xs text-t3-muted tabular-nums">{clock(starting ? 0 : voice.seconds)}</span>
            <div className="me-1.5 flex w-16 min-w-0 shrink grow">
              <VoiceWaveform levels={voice.levels} />
            </div>
          </>
        ) : (
          <>
            <LoaderCircle size={14} className="shrink-0 animate-spin text-t3-muted" />
            <span className="min-w-0 truncate text-sm text-t3-muted">Transcribing…</span>
          </>
        )}
      </div>
      {(recording || starting) && (
        <button
          type="button"
          title="Finish voice input"
          aria-label="Finish voice input"
          disabled={starting}
          onMouseDown={(event) => event.preventDefault()}
          onClick={voice.toggle}
          className={`flex size-7 shrink-0 items-center justify-center rounded-full bg-[var(--t3-primary)] text-white shadow-[var(--t3-inset-highlight)] transition-colors hover:bg-[color-mix(in_srgb,var(--t3-primary)_90%,#000)] disabled:opacity-64 ${FOCUS_RING_ON_FILL}`}
        >
          {starting ? <LoaderCircle size={14} className="animate-spin" /> : <Check size={16} />}
        </button>
      )}
    </div>
  );
}

/** The recent loudness readings as bars, newest on the right (VoiceInputPill.tsx, VoiceWaveform). */
function VoiceWaveform({ levels }: { levels: number[] }) {
  return (
    <div aria-hidden className="flex h-4 min-w-0 flex-1 items-center justify-end gap-0.5 overflow-hidden">
      {levels.map((value, index) => (
        <span
          // A bar is a slot in the sliding window, so its position is its identity.
          key={index}
          className="h-full w-0.5 shrink-0 origin-center rounded-full bg-t3-fg transition-[transform,opacity] duration-100 ease-out"
          style={{ opacity: 0.3 + value * 0.55, transform: `scaleY(${Math.max(0.2, value)})` }}
        />
      ))}
    </div>
  );
}

/** "0:07", as T3's recording pill counts (apps/web/src/components/chat/ComposerSpeechButton.tsx, formatElapsed). */
function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
