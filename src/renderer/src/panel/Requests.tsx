import {
  Check,
  ChevronUp,
  CircleAlert,
  Ellipsis,
  ExternalLink,
  Eye,
  Hammer,
  LoaderCircle,
  SquarePen,
  Terminal,
  TriangleAlert,
  Wrench,
} from "lucide-react";
import { useId, useState } from "react";
import type { PanelApprovalDecision, PanelApprovalOption, PanelQuestion, PanelRuntimeRequest } from "../../../shared/panel";
import type { PendingRequests } from "./model";
import { useDigitShortcuts } from "./useDigitShortcuts";
import { usePopoverDismiss } from "./usePopoverDismiss";
import { useQuestionStep } from "./useQuestionStep";

// A thread waiting on an approval or a question. Answering dispatches T3's own command, so the card
// disappears on the next `runtime-request.updated` event instead of being hidden locally.

/** T3's compact outline button (`variant="outline" size="xs"`). */
const outlineButton =
  "inline-flex h-6 items-center gap-1 rounded-md border border-t3-border px-2 text-xs text-t3-fg/80 transition-colors hover:bg-t3-accent hover:text-t3-fg disabled:cursor-default disabled:opacity-50";

/** T3's compact default button (`size="xs"`). */
const primaryButton =
  "inline-flex h-6 items-center gap-1 rounded-md border border-transparent bg-[var(--t3-primary)] px-2 text-xs text-white transition-colors hover:bg-[color-mix(in_srgb,var(--t3-primary)_90%,#000)] disabled:cursor-default disabled:opacity-50";

/**
 * The decisions T3 falls back to when an older approval item names none
 * (apps/web/src/components/chat/ComposerPendingApprovalActions.tsx, DEFAULT_APPROVAL_OPTIONS).
 */
const DEFAULT_APPROVAL_OPTIONS: PanelApprovalOption[] = [
  { decision: "cancel", label: "Cancel" },
  { decision: "decline", label: "Decline" },
  { decision: "acceptForSession", label: "Always allow this session" },
  { decision: "accept", label: "Approve" },
];

/** T3 keeps the two decisions a reader expects inline, decline before accept, and the rest under "More". */
const INLINE_DECISIONS: PanelApprovalDecision[] = ["decline", "accept"];

export function ApprovalCard({
  request,
  openInT3,
}: {
  request: PendingRequests["approvals"][number];
  /** Set for a thread on another machine, where `/mcp` can list an approval but not answer it. */
  openInT3: (() => void) | null;
}) {
  const [busy, setBusy] = useState<PanelApprovalDecision | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menu = usePopoverDismiss(more, () => setMore(false));
  const live = request.responseCapability.type === "live";
  const options = request.options.length > 0 ? request.options : DEFAULT_APPROVAL_OPTIONS;
  const inlineOptions = INLINE_DECISIONS.flatMap((decision) => options.filter((option) => option.decision === decision));
  const moreOptions = options.filter((option) => !INLINE_DECISIONS.includes(option.decision));
  const { icon: Icon, title } = approvalHeading(request);

  async function respond(decision: PanelApprovalDecision) {
    setBusy(decision);
    setError(null);

    const reply = await window.overlay.panel({ type: "respond", requestId: request.id, decision });

    // Main re-reads the projection after the decision, so the card leaves even if its event is missed.
    setBusy(null);

    if (!reply.ok) setError(reply.error);
  }

  return (
    <div className="min-w-0">
      <div className="flex min-h-6 min-w-0 items-center gap-1.5 text-sm leading-relaxed select-none">
        <span className="flex w-6 shrink-0 items-center justify-center">
          <Icon className="size-4 shrink-0 stroke-2 text-t3-muted/85" />
        </span>
        <span className="min-w-0 flex-1 text-t3-fg/80">{title}</span>
      </div>
      <div className="ms-7.5 flex min-w-0 flex-col gap-1 pb-1 text-xs">
        {request.prompt !== null && (
          <code
            tabIndex={0}
            data-approval-detail
            className="block max-h-40 min-w-0 overflow-auto font-mono text-xs leading-5 whitespace-pre-wrap text-t3-fg select-text [overflow-wrap:anywhere] [scrollbar-width:thin] focus-visible:ring-2 focus-visible:ring-t3-accent/70 focus-visible:outline-none focus-visible:ring-inset"
          >
            {request.prompt}
          </code>
        )}
        {request.reason !== null && <p className="text-t3-muted select-text [overflow-wrap:anywhere]">{request.reason}</p>}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-0.5">
          <span className="inline-flex items-center gap-1 text-[var(--t3-warning-foreground)]">
            <CircleAlert className="size-3 shrink-0" />
            Waiting for approval
          </span>
          <span className="text-t3-muted">·</span>
          {openInT3 !== null ? (
            <button type="button" className={outlineButton} onClick={openInT3}>
              <ExternalLink className="size-3" />
              Open in T3
            </button>
          ) : live ? (
            <>
              {inlineOptions.map((option) => (
                <ApprovalOptionButton
                  key={option.decision}
                  option={option}
                  busy={busy === option.decision}
                  disabled={busy !== null}
                  onPick={() => void respond(option.decision)}
                />
              ))}
              {moreOptions.length > 0 && (
                <div ref={menu} className="relative flex min-w-0">
                  <button
                    type="button"
                    aria-expanded={more}
                    aria-haspopup="menu"
                    aria-label="More approval options"
                    disabled={busy !== null}
                    onClick={() => setMore((value) => !value)}
                    className={outlineButton}
                  >
                    <Ellipsis className="size-3" />
                    More
                  </button>
                  {more && (
                    <div
                      role="menu"
                      aria-label="More approval options"
                      className="t3-dropdown-glass absolute bottom-full left-0 z-20 mb-1 w-[220px] overflow-hidden rounded-lg p-1 shadow-[var(--t3-shadow-dropdown)]"
                    >
                      {moreOptions.map((option) => (
                        <button
                          key={option.decision}
                          type="button"
                          role="menuitem"
                          title={option.warning}
                          aria-description={option.warning}
                          disabled={busy !== null}
                          onClick={() => {
                            setMore(false);
                            void respond(option.decision);
                          }}
                          className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-t3-fg transition-colors hover:bg-t3-accent disabled:opacity-50"
                        >
                          {busy === option.decision ? (
                            <LoaderCircle className="size-3 shrink-0 animate-spin" />
                          ) : (
                            option.warning !== undefined && (
                              <TriangleAlert className="size-3 shrink-0 text-[var(--t3-warning-foreground)]" />
                            )
                          )}
                          <span className="min-w-0 whitespace-normal">{option.label}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <span className="text-t3-muted">This approval can only be answered in T3 Code.</span>
          )}
        </div>
        {error !== null && (
          <p role="alert" className="mt-1 text-xs text-[var(--t3-error-foreground)]">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/** One of T3's inline approval decisions, with the warning it carries when the provider names one. */
function ApprovalOptionButton({
  option,
  busy,
  disabled,
  onPick,
}: {
  option: PanelApprovalOption;
  busy: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      title={option.warning}
      aria-description={option.warning}
      disabled={disabled}
      onClick={onPick}
      className={option.decision === "accept" ? primaryButton : outlineButton}
    >
      {busy ? (
        <LoaderCircle className="size-3 animate-spin" />
      ) : (
        option.warning !== undefined && <TriangleAlert className="size-3 text-[var(--t3-warning-foreground)]" />
      )}
      {option.label}
    </button>
  );
}

/** T3's approval request kinds (packages/contracts/src/providerPolicy.ts, ProviderRequestKind). */
function approvalHeading(request: PanelRuntimeRequest) {
  switch (request.kind) {
    case "command":
      return { icon: Terminal, title: "Command approval" };
    case "file-change":
      return { icon: SquarePen, title: "File change approval" };
    case "file-read":
      return { icon: Eye, title: "File read approval" };
    case "permission":
      return { icon: Wrench, title: "App permission approval" };
    case "mcp-elicitation":
      return { icon: Hammer, title: "App access approval" };
    default:
      return { icon: Wrench, title: "Approval request" };
  }
}

interface AnswerDraft {
  selected: string[];
  custom: string;
}

const EMPTY_DRAFT: AnswerDraft = { selected: [], custom: "" };

function draftKey(question: PanelQuestion, index: number) {
  return question.id ?? String(index);
}

function optionValue(option: NonNullable<PanelQuestion["options"]>[number], index: number) {
  return option.value ?? option.label ?? String(index);
}

/** The answer a draft gives, or null when the question is still unanswered. A typed answer wins. */
function draftAnswer(question: PanelQuestion, draft: AnswerDraft): string | string[] | null {
  const custom = question.allowCustomAnswer === false ? "" : draft.custom.trim();

  if (custom !== "") return custom;

  if (question.multiSelect === true) return draft.selected.length > 0 ? draft.selected : null;

  return draft.selected[0] ?? null;
}

export function QuestionCard({ request }: { request: PendingRequests["questions"][number] }) {
  const { questions } = request;
  const [drafts, setDrafts] = useState<Record<string, AnswerDraft>>(() =>
    Object.fromEntries(
      questions.map((question, index) => [draftKey(question, index), { selected: [], custom: question.initialAnswer ?? "" }]),
    ),
  );

  const step = useQuestionStep(questions.length);
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const live = request.remote === true || request.responseCapability.type === "live" || request.responseCapability.type === "message";

  const { index } = step;
  const question = questions.at(index);
  const key = question === undefined ? "" : draftKey(question, index);
  const draft = drafts[key] ?? EMPTY_DRAFT;
  const options = question?.options ?? [];
  const last = index >= questions.length - 1;
  const currentAnswered = question !== undefined && draftAnswer(question, draft) !== null;

  const answers = questions.flatMap((entry, entryIndex) => {
    const answer = draftAnswer(entry, drafts[draftKey(entry, entryIndex)] ?? EMPTY_DRAFT);

    return answer === null ? [] : [[entry.id ?? "", answer] as const];
  });

  const complete = answers.length === questions.length;

  function update(change: (current: AnswerDraft) => AnswerDraft) {
    setDrafts((current) => ({ ...current, [key]: change(current[key] ?? EMPTY_DRAFT) }));
  }

  function select(value: string) {
    if (question === undefined) return;

    const multi = question.multiSelect === true;

    // Picking an option drops a typed answer, as T3 does when an option is chosen after typing.
    update((current) => ({
      custom: "",
      selected: multi
        ? current.selected.includes(value)
          ? current.selected.filter((candidate) => candidate !== value)
          : [...current.selected, value]
        : [value],
    }));

    if (!multi && !last) step.advanceSoon(index + 1);
  }

  useDigitShortcuts(live && !collapsed && !busy, options.length, (position) => {
    const option = options[position];

    if (option !== undefined) select(optionValue(option, position));
  });

  async function send() {
    setBusy(true);
    setError(null);

    const reply = await window.overlay.panel({ type: "answer", requestId: request.id, answers: Object.fromEntries(answers) });

    // Main re-reads the projection after the answer, so the card leaves even if its event is missed.
    setBusy(false);

    if (!reply.ok) setError(reply.error);
  }

  const questionId = useId();
  const custom = question?.allowCustomAnswer !== false;
  const typed = custom && draft.custom.trim() !== "";
  const submitLabel = busy ? "Submitting..." : !last ? "Next question" : questions.length > 1 ? "Submit answers" : "Submit answer";

  return (
    <div className="overflow-hidden rounded-2xl border border-t3-border/70 bg-[color-mix(in_srgb,var(--t3-message-surface)_var(--t3-bubble-opacity),transparent)]">
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={() => setCollapsed((value) => !value)}
        className="flex w-full items-center gap-2 px-3.5 py-2 text-left"
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-t3-muted">
          <span className="shrink-0 truncate">{question?.header ?? "Question"}</span>
          {collapsed && question?.question !== undefined && (
            <>
              <span className="shrink-0">·</span>
              <span className="min-w-0 truncate">{question.question}</span>
            </>
          )}
        </span>
        {questions.length > 1 && (
          <span className="shrink-0 text-xs text-t3-muted tabular-nums">
            {index + 1}/{questions.length}
          </span>
        )}
        <ChevronUp
          className="size-3.5 shrink-0 text-t3-muted transition-transform"
          style={{ transform: collapsed ? "rotate(180deg)" : undefined }}
        />
      </button>
      {!collapsed && question === undefined && (
        <div className="px-3.5 pb-3">
          {live ? (
            <div className="flex items-center">
              <button
                type="button"
                disabled={busy}
                onClick={() => void send()}
                className="ms-auto inline-flex h-7 items-center gap-1.5 rounded-full bg-t3-fg px-3.5 text-xs font-medium text-t3-bg hover:opacity-90 disabled:cursor-default disabled:opacity-50"
              >
                {busy && <LoaderCircle className="size-3 animate-spin" />}
                {busy ? "Submitting..." : "Submit answer"}
              </button>
            </div>
          ) : (
            <p className="text-xs text-t3-muted">This question can only be answered in T3 Code.</p>
          )}
        </div>
      )}
      {!collapsed && question !== undefined && (
        <div className="px-3.5 pb-3">
          {question.question !== undefined && (
            <p id={questionId} className="text-sm leading-relaxed text-t3-fg/90 [overflow-wrap:anywhere]">
              {question.question}
            </p>
          )}
          {options.length > 0 && (
            <div
              role={question.multiSelect === true ? "group" : "radiogroup"}
              aria-labelledby={question.question !== undefined ? questionId : undefined}
              className="mt-1.5 flex flex-col gap-0.5"
            >
              {options.map((option, optionIndex) => {
                const value = optionValue(option, optionIndex);

                return (
                  <QuestionOption
                    key={value}
                    label={option.label ?? value}
                    description={option.description}
                    multi={question.multiSelect === true}
                    // A typed answer is what gets sent, so the picks it overrides stop looking chosen.
                    selected={!typed && draft.selected.includes(value)}
                    shortcut={options.length <= 9 ? optionIndex + 1 : null}
                    disabled={!live || busy}
                    onPick={() => select(value)}
                  />
                );
              })}
            </div>
          )}
          {custom && live && (
            <input
              value={draft.custom}
              onChange={(event) => update((current) => ({ ...current, custom: event.target.value }))}
              placeholder={
                options.length > 0 ? "Type your own answer, or leave this blank to use the selected option" : "Type your answer"
              }
              className="mt-2 w-full rounded-md border border-t3-border bg-[var(--t3-code-background)] px-2 py-1 text-xs text-t3-fg outline-none placeholder:text-t3-muted focus-visible:ring-1 focus-visible:ring-t3-accent/40"
            />
          )}
          {live ? (
            <div className="mt-2.5 flex items-center gap-2">
              {index > 0 && (
                <button type="button" disabled={busy} className={outlineButton} onClick={() => step.go(index - 1)}>
                  Previous
                </button>
              )}
              <button
                type="button"
                disabled={busy || (last ? !complete : !currentAnswered)}
                onClick={() => (last ? void send() : step.go(index + 1))}
                className="ms-auto inline-flex h-7 items-center gap-1.5 rounded-full bg-t3-fg px-3.5 text-xs font-medium text-t3-bg hover:opacity-90 disabled:cursor-default disabled:opacity-50"
              >
                {busy && <LoaderCircle className="size-3 animate-spin" />}
                {submitLabel}
              </button>
            </div>
          ) : (
            <p className="mt-2 text-xs text-t3-muted">This question can only be answered in T3 Code.</p>
          )}
          {error !== null && (
            <p role="alert" className="mt-1 text-xs text-[var(--t3-error-foreground)]">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** One option row, drawn as T3's radio or checkbox with its 1-9 shortcut badge. */
function QuestionOption({
  label,
  description,
  multi,
  selected,
  shortcut,
  disabled,
  onPick,
}: {
  label: string;
  description: string | undefined;
  multi: boolean;
  selected: boolean;
  shortcut: number | null;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      role={multi ? "checkbox" : "radio"}
      aria-checked={selected}
      disabled={disabled}
      onClick={onPick}
      className={`group flex w-full items-start gap-2.5 rounded-md bg-transparent px-1.5 py-1.5 text-left outline-none transition-colors duration-150 focus-visible:ring-1 focus-visible:ring-t3-accent/40 focus-visible:ring-inset disabled:cursor-default ${
        selected ? "text-t3-fg" : "text-t3-fg/70 hover:bg-t3-muted/20"
      }`}
    >
      {multi ? (
        <span
          className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-t3-fg/55 ${
            selected ? "bg-t3-fg text-t3-bg" : ""
          }`}
        >
          {selected && <Check className="size-3 stroke-3" />}
        </span>
      ) : (
        <span
          className={`mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border border-t3-fg/55 ${
            selected ? "bg-t3-fg" : ""
          }`}
        >
          {selected && <span className="size-1.5 rounded-full bg-t3-bg" />}
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium [overflow-wrap:anywhere]">{label}</span>
        {description !== undefined && description !== "" && description !== label && (
          <span className="text-[11px] text-t3-muted [overflow-wrap:anywhere]">{description}</span>
        )}
      </span>
      {shortcut !== null && (
        <kbd className="pointer-events-none inline-flex h-5 min-w-5 items-center justify-center rounded bg-t3-fg/[0.07] px-1 text-xs font-medium text-t3-muted select-none">
          {shortcut}
        </kbd>
      )}
    </button>
  );
}
