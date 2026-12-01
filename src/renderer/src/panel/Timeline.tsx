import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleHelp,
  CircleStop,
  Copy,
  FilePenLine,
  FileText,
  Globe,
  Image as ImageIcon,
  LoaderCircle,
  Pencil,
  Search,
  Sparkles,
  Terminal,
  TriangleAlert,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { PanelAttachment, PanelItem, PanelQueuedMessage, PanelRow, PanelView } from "../../../shared/panel";
import { formatAttachmentSize } from "../../../shared/attachments";
import { Markdown } from "../markdown";
import { useCopied } from "../useCopied";
import { activeRun, forceStopNotice, queuedRunEditBlockedReason, type PendingRequests, type RunStop } from "./model";
import { ApprovalCard, QuestionCard } from "./Requests";
import { failed, timelineEntries, type GroupAction, type TimelineEntry } from "./timelineRows";
import { useAttachmentUrl } from "./useAttachmentUrl";
import { useCommandOutput } from "./useCommandOutput";
import { useElapsed } from "./useElapsed";
import type { PreviewImage } from "./useImagePreview";

// One line per turn item, expanded on click. Every row keeps T3's own labels and muted tone, so the
// timeline reads like the one in T3.

type LinkHandler = (url: string) => void;

// T3's chat clock (apps/web/src/timestampFormat.ts): locale time with minutes, a day-aware short date
// for older messages, and the full date in the tooltip. The overlay ignores T3's timestampFormat setting.
const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const MONTH_FORMAT = new Intl.DateTimeFormat("en-US", { month: "long" });
const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric" });
const DATE_YEAR_FORMAT = new Intl.DateTimeFormat(undefined, { month: "numeric", day: "numeric", year: "numeric" });

/** T3's turn-item statuses that mean the item is still going (OrchestrationV2TurnItemStatus). */
const IN_PROGRESS_STATUSES = new Set(["pending", "running", "waiting"]);

interface TimelineProps {
  view: PanelView;
  pending: PendingRequests;
  /** The Stop T3 would show under the timeline, or null when none is outstanding. */
  stop: RunStop | null;
  /** Bumped on each reconnect: a running row's live output stream belongs to one socket. */
  connection: number;
  /** What T3 said about the last force stop, if anything. */
  forceStopNotice: string | null;
  /** The queued message whose text is in the composer, if any. */
  editingRunId: string | null;
  onForceStopResult(notice: string): void;
  onEditQueued(message: PanelQueuedMessage): void;
  onCancelEditQueued(): void;
  /** Resolves to an error to show, or null when the queued message was cancelled. */
  onCancelQueued(message: PanelQueuedMessage): Promise<string | null>;
  onLink: LinkHandler;
  /** Set for a thread on another machine: its approvals open in T3, which alone can answer them. */
  onOpenInT3: (() => void) | null;
  /** Opens a timeline image larger, inside the panel. */
  onImageOpen: (image: PreviewImage) => void;
}

export function Timeline(props: TimelineProps) {
  const { view, pending, stop, editingRunId, onLink, onOpenInT3 } = props;
  const editBlocked = queuedRunEditBlockedReason(pending);
  // T3 offers its Implement follow-up on the latest plan that is still active (apps/web/src/
  // components/ChatView.logic.ts, hasActionableProposedPlan); implementing it completes the plan.
  const latestPlan = view.planImplementation ? latestImplementablePlan(view) : null;
  const entries = timelineEntries(
    view.rows,
    view.runs,
    activeRun(view)?.id ?? null,
    pending.approvals.length + pending.questions.length > 0,
  );

  const drawRow = (row: PanelRow, joins?: BubbleJoins) => (
    <TimelineRow
      item={row.item}
      joins={joins}
      pending={pending}
      connection={props.connection}
      commandOutputStreaming={view.commandOutputStreaming}
      imagePreviews={view.imagePreviews}
      implementPlanId={latestPlan?.sourceItemId === row.sourceItemId ? latestPlan.planId : null}
      onLink={onLink}
      onOpenInT3={onOpenInT3}
      onImageOpen={props.onImageOpen}
    />
  );

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Entries entries={entries} drawRow={drawRow} />
      {view.queued.map((message) => (
        <QueuedMessageRow
          key={message.id}
          message={message}
          editing={editingRunId === message.runId}
          editBlocked={editBlocked}
          onEdit={props.onEditQueued}
          onCancelEdit={props.onCancelEditQueued}
          onCancel={props.onCancelQueued}
          onLink={onLink}
        />
      ))}
      {stop !== null && (
        <RunStopCard stop={stop} forceStop={view.threadForceStop} onResult={props.onForceStopResult} />
      )}
      {props.forceStopNotice !== null && (
        <p role="status" className="py-0.5 text-center text-[11px] text-t3-muted">
          {props.forceStopNotice}
        </p>
      )}
    </div>
  );
}

/**
 * A message waiting behind the active run. T3 draws it dashed and unfilled, with its edit and remove
 * controls under it (apps/web/src/components/chat/QueuedRunsControl.tsx).
 */
function QueuedMessageRow({
  message,
  editing,
  editBlocked,
  onEdit,
  onCancelEdit,
  onCancel,
  onLink,
}: {
  message: PanelQueuedMessage;
  editing: boolean;
  /** Set while an open question holds the composer, as T3 blocks the same edit. */
  editBlocked: string | null;
  onEdit: (message: PanelQueuedMessage) => void;
  onCancelEdit: () => void;
  onCancel: (message: PanelQueuedMessage) => Promise<string | null>;
  onLink: LinkHandler;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    const failure = await onCancel(message);
    setBusy(false);
    setError(failure);
  }

  return (
    <div className="group/queued flex min-w-0 flex-col items-end gap-1">
      <div className="max-w-[80%] min-w-0 rounded-2xl border border-dashed border-[color-mix(in_srgb,var(--t3-muted-foreground)_40%,transparent)] px-3 py-2 text-[length:var(--t3-font-size-prompt)] text-t3-muted">
        <Markdown text={message.text} onLink={onLink} />
      </div>
      <div className="flex min-h-5 items-center gap-1.5 pe-1 text-[11px] text-t3-muted">
        <span>Queued</span>
        {editing ? (
          <>
            <span className="text-t3-fg">Editing in the composer</span>
            <button
              type="button"
              title="Cancel editing queued message"
              aria-label="Cancel editing queued message"
              onMouseDown={(event) => event.preventDefault()}
              onClick={onCancelEdit}
              className="rounded px-1 text-[11px] text-t3-fg transition-colors hover:bg-t3-accent"
            >
              Cancel
            </button>
          </>
        ) : (
          <span className="flex items-center gap-1 opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover/queued:opacity-100">
            <button
              type="button"
              title={editBlocked ?? "Edit queued message"}
              aria-label={editBlocked ?? "Edit queued message"}
              disabled={busy || editBlocked !== null}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => onEdit(message)}
              className="flex size-5 shrink-0 items-center justify-center rounded text-t3-muted transition-colors hover:text-t3-fg disabled:opacity-40"
            >
              <Pencil size={11} />
            </button>
            <button
              type="button"
              title="Remove queued message"
              aria-label="Remove queued message"
              disabled={busy}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => void remove()}
              className="flex size-5 shrink-0 items-center justify-center rounded text-t3-muted transition-colors hover:text-t3-fg disabled:opacity-40"
            >
              {busy ? <LoaderCircle size={11} className="animate-spin" /> : <X size={11} />}
            </button>
          </span>
        )}
      </div>
      {error !== null && <p className="pe-1 text-[11px] text-[var(--t3-error-foreground)]">{error}</p>}
    </div>
  );
}

/**
 * A Stop the provider has not finished, ported from T3 (apps/web/src/components/chat/ThreadActivityBanners.tsx,
 * runStopNowItem): Force stop appears only once T3 says the provider went unresponsive, and only on a
 * server that advertises it.
 */
function RunStopCard({ stop, forceStop, onResult }: { stop: RunStop; forceStop: boolean; onResult: (notice: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const elapsed = useElapsed(stop.requestedAt);
  const unresponsive = stop.state === "unresponsive";

  async function force() {
    setBusy(true);
    setError(null);

    const reply = await window.overlay.panel({ type: "forceStop", runId: stop.runId });

    setBusy(false);

    if (!reply.ok) {
      setError(reply.error);

      return;
    }

    if ("outcome" in reply) onResult(forceStopNotice(reply.outcome, reply.sharedWithThreadIds));
  }

  return (
    <div className="rounded-xl border border-[color-mix(in_srgb,var(--t3-border)_100%,transparent)] bg-[var(--t3-popover)] p-3">
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-t3-fg">
        {unresponsive ? (
          <TriangleAlert size={13} className="text-[var(--t3-warning-foreground)]" />
        ) : (
          <CircleStop size={13} className="text-t3-muted" />
        )}
        {unresponsive ? "Agent not responding to Stop" : "Stopping"}
      </p>
      {unresponsive && <p className="mt-1 text-[11px] text-t3-muted">It may be short on memory. Force stop kills its processes.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-t3-muted">
        {elapsed !== null && <span className="tabular-nums">{elapsed}</span>}
        {unresponsive && forceStop && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void force()}
            className="flex items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--t3-border)_100%,transparent)] px-2.5 py-1 text-[12px] text-t3-fg hover:bg-t3-accent disabled:cursor-default disabled:opacity-40"
          >
            {busy && <LoaderCircle size={11} className="animate-spin" />}
            {busy ? "Force stopping..." : "Force stop"}
          </button>
        )}
      </div>
      {error !== null && <p className="mt-1 text-[11px] text-[var(--t3-error-foreground)]">{error}</p>}
    </div>
  );
}

function TimelineRow({
  item,
  joins,
  pending,
  connection,
  commandOutputStreaming,
  imagePreviews,
  implementPlanId,
  onLink,
  onOpenInT3,
  onImageOpen,
}: {
  item: PanelItem;
  /** For a user message: whether user bubbles sit directly above and below it. */
  joins: BubbleJoins | undefined;
  pending: PendingRequests;
  /** The panel's connection epoch; a reconnect reopens a running row's output stream. */
  connection: number;
  /** T3 streams a running command's output; false keeps the per-row fetch. */
  commandOutputStreaming: boolean;
  /** Image attachments draw as thumbnails; false draws chips. */
  imagePreviews: boolean;
  /** The plan this row's Implement action sends, when it is the latest active one. */
  implementPlanId: string | null;
  onLink: LinkHandler;
  /** Set for a thread on another machine: its approvals open in T3, which alone can answer them. */
  onOpenInT3: (() => void) | null;
  onImageOpen: (image: PreviewImage) => void;
}) {
  switch (item.type) {
    case "user_message":
      return <UserMessageRow item={item} joins={joins} imagePreviews={imagePreviews} onLink={onLink} onImageOpen={onImageOpen} />;
    case "assistant_message":
      return <AssistantMessageRow item={item} onLink={onLink} />;
    case "reasoning":
      return <ReasoningRow item={item} />;
    case "command_execution":
      return <CommandRow item={item} streaming={commandOutputStreaming} connection={connection} />;
    case "dynamic_tool":
      return <ToolRow item={item} />;
    case "file_change":
      return <FileChangeRow item={item} />;
    case "file_search":
      return <FileSearchRow item={item} />;
    case "web_search":
      return <WebSearchRow item={item} />;
    case "todo_list":
      return <TodoRow item={item} />;
    case "proposed_plan":
      return <PlanRow item={item} implementPlanId={implementPlanId} onLink={onLink} />;
    case "error":
      return <ErrorRow item={item} />;
    case "system_notice":
    case "compaction":
      return <NoticeRow item={item} />;
    case "subagent":
      return <SubagentRow item={item} />;
    case "run_interrupt_request":
      // T3 draws no row for the request: the Stop banner under the timeline owns it.
      return null;
    case "run_interrupt_result":
      return <NoticeRow item={item} />;
    case "approval_request": {
      const request = pending.approvals.find((candidate) => candidate.id === item.requestId);

      // A resolved approval was answered in T3 or here; its card is gone and leaves no row behind.
      return request === undefined ? null : <ApprovalCard request={request} openInT3={onOpenInT3} />;
    }

    case "user_input_request": {
      const request = pending.questions.find((candidate) => candidate.id === item.requestId);

      return request === undefined ? <MutedLine text="Asked a question" /> : <QuestionCard request={request} />;
    }

    default:
      // A nightly's new item type: T3 would draw it, the panel skips it rather than guessing.
      return null;
  }
}

// ---------------------------------------------------------------- folds and groups

/** Whether a user bubble sits under or over another, as T3 tightens the corners that touch. */
interface BubbleJoins {
  above: boolean;
  below: boolean;
}

type DrawRow = (row: PanelRow, joins?: BubbleJoins) => ReactNode;

const isUserEntry = (entry: TimelineEntry | undefined) => entry?.kind === "row" && entry.row.item.type === "user_message";

function Entries({ entries, drawRow }: { entries: readonly TimelineEntry[]; drawRow: DrawRow }) {
  return entries.map((entry, index) => (
    <Entry
      key={entry.key}
      entry={entry}
      drawRow={drawRow}
      joins={{ above: isUserEntry(entries[index - 1]), below: isUserEntry(entries[index + 1]) }}
    />
  ));
}

function Entry({ entry, drawRow, joins }: { entry: TimelineEntry; drawRow: DrawRow; joins: BubbleJoins }) {
  switch (entry.kind) {
    case "row":
      return drawRow(entry.row, joins);
    case "group":
      return <WorkGroupRow entry={entry} drawRow={drawRow} />;
    case "live":
      return <LiveWorkRow rows={entry.rows} drawRow={drawRow} />;
    case "fold":
      return <TurnFoldRow entry={entry} drawRow={drawRow} />;
    case "working":
      return <WorkingRow startedAt={entry.startedAt} />;
    case "thinking":
      return <WorkLine icon={CircleDashed} label="Thinking" shine />;
  }
}

/**
 * A settled turn's work behind T3's "Worked for …" divider (MessagesTimeline.tsx, TurnFoldTimelineRow).
 * The reply and anything still waiting on the user stay below it while it is shut.
 */
function TurnFoldRow({ entry, drawRow }: { entry: Extract<TimelineEntry, { kind: "fold" }>; drawRow: DrawRow }) {
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <>
      <div className="group/timeline-row flex items-center border-b border-t3-border/60 pe-0.5 pt-1 pb-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
          className="flex cursor-pointer items-center gap-1 rounded-md px-1 text-sm leading-relaxed text-t3-muted tabular-nums transition-colors select-none hover:text-t3-fg"
        >
          <span>{entry.label}</span>
          <Chevron className="size-3.5 shrink-0" />
        </button>
        <RowTime at={entry.at} />
      </div>
      <Entries entries={open ? entry.expanded : entry.collapsed} drawRow={drawRow} />
    </>
  );
}

/** Consecutive work under one summary line, opening into its steps (TimelineWorkGroupRows.tsx). */
function WorkGroupRow({ entry, drawRow }: { entry: Extract<TimelineEntry, { kind: "group" }>; drawRow: DrawRow }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="min-w-0">
      <WorkLine
        icon={groupIcon(entry.action)}
        label={entry.summary}
        failed={entry.failed}
        at={entry.at}
        open={open}
        onToggle={() => setOpen((value) => !value)}
        ariaLabel={entry.failed ? `${entry.summary}, tool call failed` : entry.summary}
      />
      {open && <Steps rows={entry.rows} drawRow={drawRow} />}
    </div>
  );
}

/**
 * The running turn's newest work as one line, T3's live activity row: the latest step, under the
 * latest thought while that step is a tool call. The whole row opens into every step since the last
 * message; the running step's label shines instead of carrying a spinner.
 */
function LiveWorkRow({ rows, drawRow }: { rows: readonly PanelRow[]; drawRow: DrawRow }) {
  const [open, setOpen] = useState(false);
  const latest = rows.at(-1)!.item;
  const thought = rows.findLast((row) => row.item.type === "reasoning")?.item;
  const running = IN_PROGRESS_STATUSES.has(latest.status ?? "");
  const step = stepLine(latest);

  return (
    <div className="min-w-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="group/timeline-row flex w-full min-w-0 cursor-pointer flex-col items-stretch rounded-md text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-t3-accent/70"
      >
        {thought !== undefined && thought !== latest && !open && (
          <span className="flex w-full min-w-0 items-start gap-1.5 text-sm leading-relaxed text-[var(--t3-secondary-label)]">
            <span className="flex size-6 shrink-0 items-center justify-center text-[var(--t3-icon-muted)]">
              <CircleDashed className="size-4 shrink-0" strokeWidth={2} />
            </span>
            <span className="line-clamp-3 min-w-0 flex-1 whitespace-pre-wrap">{(thought.text ?? "").trim()}</span>
          </span>
        )}
        <WorkLine icon={step.icon} label={step.label} detail={step.detail} shine={running} failed={!running && failed(latest)} at={latest.completedAt ?? latest.startedAt} />
      </button>
      {open && <Steps rows={rows} drawRow={drawRow} />}
    </div>
  );
}

/** An open group's steps, each its own expandable row, in a box that scrolls past T3's 18rem. */
function Steps({ rows, drawRow }: { rows: readonly PanelRow[]; drawRow: DrawRow }) {
  return (
    <div
      role="region"
      aria-label="Tool calls"
      className="panel-scroll flex max-h-[min(18rem,50dvh)] min-w-0 scroll-py-6 flex-col overflow-x-hidden overflow-y-auto rounded-md [scrollbar-gutter:stable]"
    >
      {rows.map((row) => (
        <Fragment key={row.sourceItemId}>{drawRow(row)}</Fragment>
      ))}
    </div>
  );
}

/** T3's "Working for 12s" under the prompt of the turn that is running. */
function WorkingRow({ startedAt }: { startedAt: string | null }) {
  const elapsed = useElapsed(startedAt);

  return (
    <div className="border-b border-t3-border/60 pe-0.5 pt-1 pb-2">
      <p className="px-1 text-sm leading-relaxed text-t3-muted tabular-nums">{elapsed === null ? "Working..." : `Working for ${elapsed}`}</p>
    </div>
  );
}

/**
 * One work-log line as T3 draws it (TimelineWorkEntryRow): a 24px icon slot, the label in the secondary
 * tone (only a failure changes its colour), and the step's time on hover. With `onToggle` the line is a
 * button that opens the row; T3 draws no chevron on work rows.
 */
function WorkLine({
  icon: Icon,
  label,
  detail,
  badge,
  failed = false,
  shine = false,
  at,
  open,
  onToggle,
  ariaLabel,
}: {
  icon: LucideIcon;
  label: string;
  /** A monospace detail after the label, e.g. the command or file. */
  detail?: string;
  badge?: ReactNode;
  failed?: boolean;
  /** Set while the step runs: the label carries T3's live shimmer. */
  shine?: boolean;
  at?: string | null;
  open?: boolean;
  onToggle?: () => void;
  ariaLabel?: string;
}) {
  const hasDetail = detail !== undefined && detail !== "";
  const tone = failed ? "text-[var(--t3-error-foreground)]" : "text-[var(--t3-secondary-label)]";
  const line = "group/timeline-row flex min-h-6 w-full min-w-0 items-center gap-1.5 text-start text-sm leading-relaxed select-none";

  const content = (
    <>
      <span className="flex size-6 shrink-0 items-center justify-center text-[var(--t3-icon-muted)]">
        <Icon className="size-4 shrink-0" strokeWidth={2} />
      </span>
      <span className={`flex min-w-0 flex-1 items-baseline gap-1.5 transition-colors ${tone} ${onToggle !== undefined && !failed ? "group-hover/timeline-row:text-t3-fg" : ""}`}>
        <span className={`${hasDetail ? "shrink-0" : "min-w-0 truncate"} ${shine ? "live-tool-shine" : ""}`}>
          {label}
          {shine && <span className="sr-only">, running</span>}
          {failed && <span className="sr-only">, failed</span>}
        </span>
        {hasDetail && <span className="min-w-0 truncate font-mono text-xs">{detail}</span>}
      </span>
      {failed && <CircleAlert className="size-3 shrink-0 text-[var(--t3-error-foreground)]" aria-hidden="true" />}
      {badge}
      <RowTime at={at} />
    </>
  );

  if (onToggle === undefined) return <span className={line}>{content}</span>;

  return (
    <button type="button" aria-expanded={open} aria-label={ariaLabel} onClick={onToggle} className={`${line} cursor-pointer rounded-md`}>
      {content}
    </button>
  );
}

/** A row's time, shown while the row is hovered or focused. */
function RowTime({ at }: { at: string | null | undefined }) {
  return messageTimestamp(
    at ?? undefined,
    "ms-auto ps-2 text-xs text-t3-muted opacity-0 transition-opacity group-focus-within/timeline-row:opacity-100 group-hover/timeline-row:opacity-100",
  );
}

function groupIcon(action: GroupAction): LucideIcon {
  switch (action) {
    case "command":
      return Terminal;
    case "edit":
      return FilePenLine;
    case "read":
      return FileText;
    case "code-search":
      return Search;
    case "search":
      return Globe;
    case "reasoning":
      return CircleDashed;
    default:
      return Wrench;
  }
}

/** A step's icon, verb and detail, as its own row draws them. */
interface StepLine {
  icon: LucideIcon;
  label: string;
  detail?: string;
}

/** One step's line as its own row draws it, for the live row's single line. */
function stepLine(item: PanelItem): StepLine {
  switch (item.type) {
    case "reasoning":
      return { icon: CircleDashed, label: firstLine((item.text ?? "").trim()) };
    case "command_execution":
      return { icon: Terminal, label: "Ran", detail: firstLine(item.input ?? "") };
    case "file_change":
      return { icon: FilePenLine, label: "Edited", detail: item.fileName ?? "" };
    case "file_search":
      return { icon: Search, label: "Searched files", detail: item.pattern ?? "" };
    case "web_search":
      return { icon: Globe, label: "Searched the web" };
    default: {
      const skill = skillName(item);

      return skill === null ? { icon: Wrench, label: "Called", detail: item.toolName ?? "" } : { icon: Sparkles, label: "Skill", detail: skill };
    }
  }
}

// ---------------------------------------------------------------- messages

function UserMessageRow({
  item,
  joins,
  imagePreviews,
  onLink,
  onImageOpen,
}: {
  item: PanelItem;
  joins: BubbleJoins | undefined;
  imagePreviews: boolean;
  onLink: LinkHandler;
  onImageOpen: (image: PreviewImage) => void;
}) {
  const text = item.text ?? "";
  const queued = item.inputIntent === "queued_turn" && item.status !== "completed";
  const attachments = item.attachments ?? [];

  return (
    <div className="group/msg flex min-w-0 flex-col items-end gap-1">
      {attachments.length > 0 && (
        <div className="flex max-w-[80%] flex-wrap justify-end gap-1.5">
          {attachments.map((attachment) =>
            attachment.type === "image" && imagePreviews ? (
              <MessageImage key={attachment.id} attachment={attachment} onOpen={onImageOpen} />
            ) : (
              <span
                key={attachment.id}
                title={attachment.name}
                className="flex max-w-full min-w-0 items-center gap-1 rounded-lg border border-[color-mix(in_srgb,var(--t3-border)_100%,transparent)] bg-[color-mix(in_srgb,var(--t3-message-surface)_var(--t3-bubble-opacity),transparent)] px-2 py-1 text-[11px] text-t3-fg"
              >
                {attachment.type === "image" ? (
                  <ImageIcon size={12} className="shrink-0 text-t3-muted" />
                ) : (
                  <FileText size={12} className="shrink-0 text-t3-muted" />
                )}
                <span className="min-w-0 truncate">{attachment.name}</span>
                <span className="shrink-0 text-t3-muted">{formatAttachmentSize(attachment.sizeBytes)}</span>
              </span>
            ),
          )}
        </div>
      )}
      <div
        className={`max-w-[80%] min-w-0 rounded-2xl p-3 text-[length:var(--t3-font-size-prompt)] text-[var(--t3-foreground)] ${joins?.above === true ? "rounded-tr-md" : ""} ${joins?.below === true ? "rounded-br-md" : ""}`}
        style={{ backgroundColor: "color-mix(in srgb, var(--t3-message-surface) var(--t3-bubble-opacity), transparent)" }}
      >
        <Markdown text={text} onLink={onLink} />
      </div>
      <div className="flex min-h-5 items-center gap-2 pe-1">
        {queued && <span className="text-xs text-t3-muted">Queued</span>}
        <MessageMeta text={text} at={item.startedAt ?? item.completedAt} timeFirst />
      </div>
    </div>
  );
}

/**
 * A sent image, drawn from T3's signed asset URL as its web client draws one. A URL that cannot be
 * minted, or has expired twice, leaves the attachment's chip in place instead of an empty tile.
 */
function MessageImage({ attachment, onOpen }: { attachment: PanelAttachment; onOpen: (image: PreviewImage) => void }) {
  const { url, error, retry } = useAttachmentUrl(attachment.id);

  if (error !== null) {
    return (
      <span
        title={`${attachment.name}: ${error}`}
        className="flex max-w-full min-w-0 items-center gap-1 rounded-lg border border-[color-mix(in_srgb,var(--t3-border)_100%,transparent)] bg-[color-mix(in_srgb,var(--t3-message-surface)_var(--t3-bubble-opacity),transparent)] px-2 py-1 text-[11px] text-t3-fg"
      >
        <ImageIcon size={12} className="shrink-0 text-t3-muted" />
        <span className="min-w-0 truncate">{attachment.name}</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      title={attachment.name}
      aria-label={`Open ${attachment.name}`}
      disabled={url === null}
      onClick={() => {
        if (url !== null) onOpen({ url, name: attachment.name });
      }}
      className="size-24 shrink-0 overflow-hidden rounded-lg border border-[color-mix(in_srgb,var(--t3-border)_100%,transparent)] bg-[color-mix(in_srgb,var(--t3-message-surface)_var(--t3-bubble-opacity),transparent)] transition-opacity hover:opacity-90 disabled:cursor-default"
    >
      {url === null ? (
        <span className="flex size-full items-center justify-center text-t3-muted">
          <ImageIcon size={14} />
        </span>
      ) : (
        <img
          src={url}
          alt={attachment.name}
          loading="lazy"
          draggable={false}
          onError={retry}
          className="size-full object-cover"
        />
      )}
    </button>
  );
}

function AssistantMessageRow({ item, onLink }: { item: PanelItem; onLink: LinkHandler }) {
  const text = item.text ?? "";

  return (
    <div className="group/msg min-w-0 px-1 py-0.5 text-[length:var(--t3-font-size-prompt)] leading-relaxed text-[var(--t3-message-foreground)]">
      <Markdown text={text} onLink={onLink} />
      <div className="flex min-h-5 items-center">
        <MessageMeta text={text} at={item.completedAt ?? item.startedAt} />
      </div>
    </div>
  );
}

/** T3's hover chrome under a message: its time, and a button that copies the message's text. */
function MessageMeta({ text, at, timeFirst = false }: { text: string; at: string | undefined; timeFirst?: boolean }) {
  const time = messageTimestamp(at);

  return (
    <div className="flex items-center gap-1 text-xs text-t3-muted tabular-nums opacity-0 transition-opacity duration-200 focus-within:opacity-100 group-hover/msg:opacity-100">
      {timeFirst && time}
      <CopyButton text={text} />
      {!timeFirst && time}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const { copied, copy } = useCopied();

  return (
    <button
      type="button"
      title="Copy message"
      aria-label="Copy message"
      onClick={() => copy(text)}
      className="flex size-5 shrink-0 items-center justify-center rounded text-t3-muted transition-colors hover:text-t3-fg"
    >
      {copied ? <Check size={12} className="text-[var(--t3-primary)]" /> : <Copy size={12} />}
    </button>
  );
}

/** T3's `formatDayAwareTimestamp` and `formatChatTimestampTooltip` for one item. */
function messageTimestamp(iso: string | undefined, className = ""): ReactNode {
  if (iso === undefined) return null;
  const date = new Date(iso);

  if (Number.isNaN(date.getTime())) return null;
  const time = TIME_FORMAT.format(date);
  const today = new Date();
  const days = dayIndex(today) - dayIndex(date);
  const dateFormat = date.getFullYear() === today.getFullYear() ? DATE_FORMAT : DATE_YEAR_FORMAT;
  const label = days <= 0 ? time : days === 1 ? `yesterday at ${time}` : `${dateFormat.format(date)} ${time}`;
  const day = date.getDate();
  const title = `${time}, ${day}${ordinal(day)} ${MONTH_FORMAT.format(date)} ${date.getFullYear()}`;

  return (
    <span title={title} className={`shrink-0 tabular-nums ${className}`}>
      {label}
    </span>
  );
}

/** Days since the epoch by local calendar day, so a comparison across a DST change still counts days. */
function dayIndex(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
}

function ordinal(day: number): string {
  const lastTwo = day % 100;

  if (lastTwo >= 11 && lastTwo <= 13) return "th";

  switch (day % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

// ---------------------------------------------------------------- expandable rows

/** Under a work line: indented past its icon slot, as T3 indents a step's details. */
const details = "ms-7 mt-1 mb-1.5 flex min-w-0 flex-col gap-1.5";

/** A work row that opens on click. `detail` is the one-line summary; `children` is what it opens into. */
function Expandable({
  icon,
  label,
  detail,
  badge,
  failed = false,
  shine = false,
  at,
  open,
  onToggle,
  children,
}: {
  icon: LucideIcon;
  label: string;
  detail?: string;
  badge?: ReactNode;
  failed?: boolean;
  shine?: boolean;
  at: string | undefined;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <WorkLine icon={icon} label={label} detail={detail} badge={badge} failed={failed} shine={shine} at={at} open={open} onToggle={onToggle} />
      {open && <div className={details}>{children}</div>}
    </div>
  );
}

/** Expandable with its own open state, for rows whose body needs nothing loaded. */
function SimpleExpandable(props: Omit<Parameters<typeof Expandable>[0], "open" | "onToggle">) {
  const [open, setOpen] = useState(false);

  return <Expandable {...props} open={open} onToggle={() => setOpen((value) => !value)} />;
}

function CodeBlock({ text }: { text: string }) {
  return (
    <pre className="max-h-40 overflow-auto rounded-md border border-t3-border/70 bg-t3-code/80 px-2 py-1 font-mono text-xs leading-5 whitespace-pre-wrap select-text">
      {text}
    </pre>
  );
}

const itemTime = (item: PanelItem) => item.completedAt ?? item.startedAt;

function ReasoningRow({ item }: { item: PanelItem }) {
  return (
    <SimpleExpandable icon={CircleDashed} label={item.title ?? "Thought"} at={itemTime(item)}>
      <p className="max-h-40 overflow-auto text-xs leading-5 whitespace-pre-wrap text-t3-muted select-text">{item.text ?? ""}</p>
    </SimpleExpandable>
  );
}

/** T3 sends long tool output truncated; the full body comes from `getTurnItem` when the row opens. */
function useFullItem(item: PanelItem, open: boolean) {
  const [full, setFull] = useState<PanelItem | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || item.outputOmitted !== true || full !== null || error !== null) return;
    let cancelled = false;
    void window.overlay.panel({ type: "turnItem", itemId: item.id }).then((reply) => {
      if (cancelled) return;

      if (reply.ok && "item" in reply) setFull(reply.item);
      else if (!reply.ok) setError(reply.error);
    });

    return () => {
      cancelled = true;
    };
  }, [open, item, full, error]);

  return { full, error };
}

function CommandRow({ item, streaming, connection }: { item: PanelItem; streaming: boolean; connection: number }) {
  const [open, setOpen] = useState(false);
  const running = IN_PROGRESS_STATUSES.has(item.status ?? "");
  const live = useCommandOutput(item, open, streaming, connection);
  const output = live.output;
  const shown = output !== null && output !== "";
  const exitCode = item.exitCode ?? null;

  return (
    <Expandable
      icon={Terminal}
      label="Ran"
      detail={firstLine(item.input ?? "")}
      failed={!running && failed(item)}
      shine={running}
      badge={exitCode !== null && exitCode !== 0 && <span className="shrink-0 text-xs text-[var(--t3-error-foreground)] tabular-nums">exit {exitCode}</span>}
      at={itemTime(item)}
      open={open}
      onToggle={() => setOpen((value) => !value)}
    >
      <CodeBlock text={`$ ${item.input ?? ""}`} />
      {live.error !== null ? (
        <p className="text-xs text-t3-muted">Could not load the output: {live.error}</p>
      ) : !shown ? (
        running ? null : <p className="text-xs text-t3-muted">No output</p>
      ) : (
        <>
          {live.truncated && <p className="text-xs text-t3-muted">Earlier output not shown</p>}
          <CodeBlock text={output} />
        </>
      )}
    </Expandable>
  );
}

/**
 * The skill a tool call invoked, or null for any other tool. T3 records one as a dynamic tool titled
 * `Skill: <name>`, whose input names it too (Claude's `Skill` tool takes `{ skill, args? }`).
 */
function skillName(item: PanelItem): string | null {
  if (item.title?.startsWith("Skill: ") === true) {
    const name = item.title.slice("Skill: ".length).trim();

    if (name !== "") return name;
  }

  if (item.toolName !== "Skill" || item.toolInput === undefined) return null;

  try {
    const input: { skill?: string } | null = JSON.parse(item.toolInput);
    const name = input?.skill?.trim() ?? "";

    return name === "" ? null : name;
  } catch {
    // Input that isn't JSON, or whose `skill` isn't text, names no skill.
    return null;
  }
}

function ToolRow({ item }: { item: PanelItem }) {
  const [open, setOpen] = useState(false);
  const { full, error } = useFullItem(item, open);
  const output = (full ?? item).output ?? null;
  const input = item.toolInput;
  const skill = skillName(item);
  const running = IN_PROGRESS_STATUSES.has(item.status ?? "");

  return (
    <Expandable
      icon={skill !== null ? Sparkles : Wrench}
      label={skill !== null ? "Skill" : "Called"}
      detail={skill ?? item.toolName ?? item.title ?? ""}
      failed={!running && failed(item)}
      shine={running}
      at={itemTime(item)}
      open={open}
      onToggle={() => setOpen((value) => !value)}
    >
      {input !== undefined && <CodeBlock text={input} />}
      {error !== null ? (
        <p className="text-xs text-t3-muted">Could not load the output: {error}</p>
      ) : output !== null ? (
        <CodeBlock text={output} />
      ) : null}
    </Expandable>
  );
}

/** T3's diff counts: additions and deletions in its diff colours. */
function DiffCounts({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="shrink-0 font-mono text-xs tabular-nums">
      <span className="text-[var(--t3-diff-addition)]">+{additions}</span>{" "}
      <span className="text-[var(--t3-diff-deletion)]">−{deletions}</span>
    </span>
  );
}

function FileChangeRow({ item }: { item: PanelItem }) {
  const changes = item.changes ?? [];
  const additions = item.additions ?? null;
  const deletions = item.deletions ?? null;

  return (
    <SimpleExpandable
      icon={FilePenLine}
      label="Edited"
      detail={String(item.fileName ?? "")}
      failed={failed(item)}
      at={itemTime(item)}
      badge={additions === null && deletions === null ? undefined : <DiffCounts additions={additions ?? 0} deletions={deletions ?? 0} />}
    >
      <div className="flex flex-col gap-0.5 text-xs leading-5 text-t3-muted">
        {changes.length === 0 && <p>No file details</p>}
        {changes.map((change, index) => (
          <p key={index} className="flex min-w-0 gap-2">
            <span className="min-w-0 flex-1 truncate font-mono">{change.path ?? change.fileName ?? ""}</span>
            <DiffCounts additions={change.additions ?? 0} deletions={change.deletions ?? 0} />
          </p>
        ))}
      </div>
    </SimpleExpandable>
  );
}

function FileSearchRow({ item }: { item: PanelItem }) {
  const results = item.results ?? [];

  return (
    <SimpleExpandable icon={Search} label="Searched files" detail={String(item.pattern ?? "")} at={itemTime(item)}>
      <div className="flex max-h-40 flex-col overflow-auto font-mono text-xs leading-5 text-t3-muted select-text">
        {results.length === 0 && <p>No matches</p>}
        {results.map((path, index) => (
          <p key={index} className="truncate">
            {path}
          </p>
        ))}
      </div>
    </SimpleExpandable>
  );
}

function WebSearchRow({ item }: { item: PanelItem }) {
  return <WorkLine icon={Globe} label="Searched the web" detail={(item.patterns ?? []).join(" · ")} at={itemTime(item)} />;
}

// ---------------------------------------------------------------- static rows

function TodoRow({ item }: { item: PanelItem }) {
  const steps = item.steps ?? [];

  return (
    <div className="flex flex-col gap-0.5 py-0.5 text-[12px]">
      {steps.map((step, index) => {
        const done = step.status === "completed" || step.status === "done";

        return (
          <p key={step.id ?? index} className="flex min-w-0 items-center gap-1.5">
            {done ? (
              <CircleCheck size={12} className="shrink-0 text-[var(--t3-success-foreground)]" />
            ) : step.status === "in_progress" || step.status === "running" ? (
              <CircleDashed size={12} className="shrink-0 text-t3-muted" />
            ) : (
              <Circle size={12} className="shrink-0 text-t3-muted" />
            )}
            <span className={done ? "min-w-0 truncate text-t3-muted line-through" : "min-w-0 truncate"}>{step.text ?? ""}</span>
          </p>
        );
      })}
    </div>
  );
}

function PlanRow({ item, implementPlanId, onLink }: { item: PanelItem; implementPlanId: string | null; onLink: LinkHandler }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function implement() {
    if (implementPlanId === null || busy) return;

    setBusy(true);
    setError(null);

    const reply = await window.overlay.panel({ type: "implementPlan", planId: implementPlanId });

    setBusy(false);

    if (!reply.ok) setError(reply.error);
  }

  return (
    <div className="min-w-0 rounded-xl border border-[color-mix(in_srgb,var(--t3-border)_100%,transparent)] p-3">
      <p className="mb-1 text-[11px] text-t3-muted">Plan</p>
      <div className="text-[length:var(--t3-font-size-prompt)] leading-relaxed">
        <Markdown text={item.markdown ?? ""} onLink={onLink} />
      </div>
      {implementPlanId !== null && (
        <div className="mt-2 flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void implement()}
            className="flex items-center gap-1.5 rounded-lg border border-[color-mix(in_srgb,var(--t3-border)_100%,transparent)] px-2.5 py-1 text-[12px] text-t3-fg transition-colors hover:bg-t3-accent disabled:cursor-default disabled:opacity-40"
          >
            {busy && <LoaderCircle size={11} className="animate-spin" />}
            {busy ? "Implementing…" : "Implement"}
          </button>
          {error !== null && <span className="min-w-0 truncate text-[11px] text-[var(--t3-error-foreground)]">{error}</span>}
        </div>
      )}
    </div>
  );
}

/** The latest plan row whose plan is still active, with the plan id its Implement action sends. */
function latestImplementablePlan(view: PanelView): { sourceItemId: string; planId: string } | null {
  for (let index = view.rows.length - 1; index >= 0; index -= 1) {
    const row = view.rows[index]!;

    if (row.item.type !== "proposed_plan" || row.item.planId === undefined || row.item.streaming === true) continue;

    const plan = view.plans.find((candidate) => candidate.id === row.item.planId);

    return plan?.kind === "proposed_plan" && plan.status === "active" ? { sourceItemId: row.sourceItemId, planId: plan.id } : null;
  }

  return null;
}

function ErrorRow({ item }: { item: PanelItem }) {
  return (
    <div className="flex min-w-0 items-start gap-1.5 text-sm leading-relaxed text-[var(--t3-error-foreground)]">
      <span className="flex size-6 shrink-0 items-center justify-center">
        <CircleAlert className="size-4 shrink-0" strokeWidth={2} />
      </span>
      <span className="min-w-0 py-px whitespace-pre-wrap select-text">{item.failure?.message ?? item.title ?? "The turn failed"}</span>
    </div>
  );
}

function NoticeRow({ item }: { item: PanelItem }) {
  const text = item.message ?? item.summary ?? "";

  return <p className="py-0.5 text-center text-[11px] text-t3-muted">{text}</p>;
}

function SubagentRow({ item }: { item: PanelItem }) {
  const detail = item.progress === undefined || item.progress === "" ? item.status ?? "" : item.progress;

  return <WorkLine icon={CircleDashed} label="Subagent" detail={detail} shine={IN_PROGRESS_STATUSES.has(item.status ?? "")} at={itemTime(item)} />;
}

function MutedLine({ text }: { text: string }) {
  return <WorkLine icon={CircleHelp} label={text} />;
}

function firstLine(text: string): string {
  const line = text.split(/\r?\n/, 1)[0] ?? "";

  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
}
