import type { PanelItem, PanelRow, PanelRun } from "../../../shared/panel";
import { formatDuration } from "./useElapsed";

// How T3 folds and groups a thread's turn items, ported from apps/web/src/components/chat/
// MessagesTimeline.logic.ts (deriveTurnFolds, deriveMessagesTimelineRows) and packages/client-runtime/
// src/work-log/presentation.ts (summarizeToolGroup). The core only: superseded attempts, compaction
// dividers and T3's sentences for its own MCP tools are not drawn apart here.

/** One line of the timeline: an item as it is, or several drawn as one. */
export type TimelineEntry =
  | { kind: "row"; key: string; row: PanelRow }
  /** Consecutive work of one run under one summary, e.g. "Ran 3 commands and read 2 files". */
  | { kind: "group"; key: string; summary: string; action: GroupAction; failed: boolean; at: string | null; rows: PanelRow[] }
  /** The active run's newest work, drawn as its latest step. */
  | { kind: "live"; key: string; rows: PanelRow[] }
  /** A settled turn's work behind "Worked for …"; `collapsed` is what stays visible while it is shut. */
  | { kind: "fold"; key: string; label: string; at: string | null; collapsed: TimelineEntry[]; expanded: TimelineEntry[] }
  | { kind: "working"; key: string; startedAt: string | null }
  | { kind: "thinking"; key: string };

/** What a group mostly did; `mixed` when its steps differ, `reasoning` when it only thought. */
export type GroupAction = ToolAction | "mixed" | "reasoning";

type ToolAction = "command" | "edit" | "read" | "code-search" | "search" | "other";

/** The item types T3 draws as work log entries, which group with their neighbours. */
const WORK_TYPES = new Set(["reasoning", "command_execution", "dynamic_tool", "file_change", "file_search", "web_search"]);

/** Items a settled turn folds away. Questions and approvals stay, as T3 keeps answered ones visible. */
const FOLDABLE_TYPES = new Set([...WORK_TYPES, "assistant_message", "error", "todo_list", "subagent"]);

const IN_PROGRESS = new Set(["pending", "running", "waiting"]);

const isWork = (item: PanelItem) => WORK_TYPES.has(item.type);

const isSteer = (item: PanelItem) =>
  item.type === "user_message" && (item.inputIntent === "steer" || item.inputIntent === "promoted_queued_to_steer");

/**
 * The timeline as T3 draws it. `activeRunId` is the run still working; `waiting` is set while the
 * thread waits on an approval or a question, when nothing is thinking.
 */
export function timelineEntries(rows: readonly PanelRow[], runs: readonly PanelRun[], activeRunId: string | null, waiting: boolean): TimelineEntry[] {
  // A thought with no text yet is T3's "Thinking" row, not a line of its own.
  const shown = rows.filter((row) => row.item.type !== "reasoning" || (row.item.text ?? "").trim() !== "");
  const runsById = new Map(runs.map((run) => [run.id, run]));
  const folds = foldableRuns(shown, runsById, activeRunId, runs.at(-1)?.id ?? null);
  const live = liveRowIds(shown, activeRunId);
  const entries: TimelineEntry[] = [];
  let segment: PanelRow[] = [];
  let steer: PanelRow | null = null;
  const continued = new Set<string>();

  // T3 puts the clock right under the last prompt, whichever run it started, and at the top when no
  // prompt is loaded (deriveMessagesTimelineRows, activeTurnHeaderIndex).
  const lastPrompt = shown.findLast((row) => row.item.type === "user_message" && !isSteer(row.item));
  const working: TimelineEntry | null =
    activeRunId === null ? null : { kind: "working", key: "working", startedAt: runsById.get(activeRunId)?.startedAt ?? null };

  if (working !== null && lastPrompt === undefined) entries.push(working);

  const flush = () => {
    if (segment.length === 0) return;
    entries.push(...segmentEntries(segment, steer, folds, runsById, live, continued));
    segment = [];
  };

  for (const row of shown) {
    if (row.item.type !== "user_message") {
      segment.push(row);
      continue;
    }

    flush();
    entries.push({ kind: "row", key: row.sourceItemId, row });
    steer = isSteer(row.item) ? row : null;

    if (working !== null && row === lastPrompt) entries.push(working);
  }

  flush();

  if (activeRunId === null) return entries;

  const last = shown.at(-1)?.item;
  const replying = last?.type === "assistant_message" && last.streaming === true;

  if (live.size === 0 && !replying && !waiting) entries.push({ kind: "thinking", key: "thinking" });

  return entries;
}

/** A run whose settled work folds, with the reply it folds above. */
interface Fold {
  run: PanelRun;
  /** The run's last assistant message, which stays out of the fold. */
  terminal: PanelRow | null;
}

/**
 * The runs T3 folds: settled, not failed, not the stop the user just made, and not still streaming.
 * A failed run stays itemized, one row per step, so the failure reads in place.
 */
function foldableRuns(rows: readonly PanelRow[], runs: Map<string, PanelRun>, activeRunId: string | null, latestRunId: string | null): Map<string, Fold> {
  const folds = new Map<string, Fold>();
  const excluded = new Set<string>();

  for (const row of rows) {
    const runId = row.item.runId;

    if (runId === null || excluded.has(runId)) continue;

    const run = runs.get(runId);
    const failedItem = row.item.type === "error" && row.item.status === "failed";
    const streaming = row.item.type === "assistant_message" && row.item.streaming === true;
    const stoppedLast = (run?.status === "interrupted" || run?.status === "cancelled") && runId === latestRunId;

    if (run === undefined || runId === activeRunId || run.status === "failed" || failedItem || streaming || stoppedLast) {
      excluded.add(runId);
      folds.delete(runId);
      continue;
    }

    const fold = folds.get(runId) ?? { run, terminal: null };

    if (row.item.type === "assistant_message") fold.terminal = row;
    folds.set(runId, fold);
  }

  return folds;
}

/** The active run's trailing work, which T3 draws as one live row. */
function liveRowIds(rows: readonly PanelRow[], activeRunId: string | null): Set<string> {
  const ids = new Set<string>();

  if (activeRunId === null) return ids;

  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;

    if (!isWork(row.item) || row.item.runId !== activeRunId) break;
    ids.add(row.sourceItemId);
  }

  return ids;
}

/** One stretch between prompts: folded when its run settled, grouped either way. */
function segmentEntries(
  segment: PanelRow[],
  steer: PanelRow | null,
  folds: Map<string, Fold>,
  runs: Map<string, PanelRun>,
  live: Set<string>,
  continued: Set<string>,
): TimelineEntry[] {
  const runId = segment.find((row) => FOLDABLE_TYPES.has(row.item.type))?.item.runId ?? null;
  const fold = runId === null ? undefined : folds.get(runId);
  // A failed run is drawn one step per row, as T3 itemizes it.
  const itemized = runId !== null && !folds.has(runId) && runs.get(runId)?.status === "failed";

  if (fold === undefined) return groupEntries(segment, live, itemized);

  const terminalPosition = fold.terminal?.position ?? Number.POSITIVE_INFINITY;

  const hidden = (row: PanelRow) => {
    const { item } = row;

    if (item.runId !== runId || !FOLDABLE_TYPES.has(item.type) || row === fold.terminal) return false;

    if (item.type === "subagent" && IN_PROGRESS.has(item.status ?? "")) return false;

    // Work that finished after the reply folds too; anything else after it stays in view.
    return row.position < terminalPosition || (isWork(item) && !IN_PROGRESS.has(item.status ?? "") && !failed(item));
  };

  if (!segment.some(hidden)) return groupEntries(segment, live, false);

  // The first stretch of a run keeps the whole turn's time; one after a steer counts from the steer.
  const first = steer === null || !continued.has(fold.run.id);
  continued.add(fold.run.id);

  return [
    {
      kind: "fold",
      key: `fold:${segment[0]!.sourceItemId}`,
      label: first ? turnLabel(fold.run, segment) : continuedLabel(steer, segment),
      at: lastEnd(segment),
      collapsed: groupEntries(
        segment.filter((row) => !hidden(row)),
        live,
        false,
      ),
      expanded: groupEntries(segment, live, false),
    },
  ];
}

/** T3's "Worked for 2m 3s", or "You stopped after …" for a run the user stopped. */
function turnLabel(run: PanelRun, segment: readonly PanelRow[]): string {
  const ms =
    run.startedAt !== null && run.completedAt !== null
      ? elapsed(run.startedAt, run.completedAt)
      : elapsed(segment[0]?.item.startedAt ?? null, lastEnd(segment));
  const duration = ms === null ? null : formatDuration(ms);
  const stopped = run.status === "interrupted" || run.status === "cancelled";

  if (stopped) return duration === null ? "You stopped this response" : `You stopped after ${duration}`;

  return duration === null ? "Worked" : `Worked for ${duration}`;
}

function continuedLabel(steer: PanelRow | null, segment: readonly PanelRow[]): string {
  const ms = elapsed(steer?.item.startedAt ?? null, lastEnd(segment));

  return ms === null ? "Continued" : `Continued for ${formatDuration(ms)}`;
}

function lastEnd(rows: readonly PanelRow[]): string | null {
  let latest: string | null = null;

  for (const { item } of rows) {
    const end = item.completedAt ?? item.startedAt ?? null;

    if (end !== null && (latest === null || Date.parse(end) > Date.parse(latest))) latest = end;
  }

  return latest;
}

function elapsed(start: string | null, end: string | null): number | null {
  if (start === null || end === null) return null;
  const ms = Date.parse(end) - Date.parse(start);

  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/**
 * Consecutive work of one run becomes one group; a single step keeps its own row and label. Only work
 * types chunk, so an error, notice, todo list or compaction always breaks a group.
 */
function groupEntries(rows: readonly PanelRow[], live: Set<string>, itemized: boolean): TimelineEntry[] {
  const entries: TimelineEntry[] = [];

  for (let index = 0; index < rows.length; ) {
    const first = rows[index]!;
    let end = index + 1;

    if (isWork(first.item) && !itemized) {
      while (end < rows.length && isWork(rows[end]!.item) && rows[end]!.item.runId === first.item.runId) end += 1;
    }

    const chunk = rows.slice(index, end);
    index = end;

    if (live.has(first.sourceItemId)) {
      entries.push({ kind: "live", key: `live:${first.sourceItemId}`, rows: chunk });
    } else if (chunk.length === 1) {
      entries.push({ kind: "row", key: first.sourceItemId, row: first });
    } else {
      const items = chunk.map((row) => row.item);
      const latestTool = items.findLast((item) => item.type !== "reasoning");

      entries.push({
        kind: "group",
        key: `group:${first.sourceItemId}`,
        summary: summarize(items),
        action: groupAction(items),
        failed: latestTool !== undefined && failed(latestTool),
        at: lastEnd(chunk),
        rows: chunk,
      });
    }
  }

  return entries;
}

/** T3's failed-tool test: a failed status, a non-zero exit, or output T3 read as a failure. */
export function failed(item: PanelItem): boolean {
  return item.status === "failed" || (item.exitCode !== undefined && item.exitCode !== 0) || item.outputIndicatesFailure === true;
}

/** T3's classifyToolActivity, for the item types the overlay draws. */
function toolAction(item: PanelItem): ToolAction {
  switch (item.type) {
    case "command_execution":
      return "command";
    case "file_change":
      return "edit";
    case "web_search":
      return "search";
    case "file_search":
      return "code-search";
  }

  // An MCP tool's name carries its server ("mcp__server__tool"), which T3 does not classify.
  const name = item.toolName?.trim() ?? "";

  if (name === "" || /__|[./]/u.test(name)) return "other";

  const token = name.replace(/[_\s-]/gu, "").toLowerCase();

  if (["find", "grep", "glob", "rg", "ls"].includes(token)) return "code-search";

  if (["terminal", "bash", "shell"].includes(token)) return "command";

  if (token === "read" || token === "readfile") return "read";

  return "other";
}

function groupAction(items: readonly PanelItem[]): GroupAction {
  const tools = items.filter((item) => item.type !== "reasoning");

  if (tools.length === 0) return "reasoning";
  const actions = new Set(tools.map(toolAction));

  return actions.size === 1 ? actions.values().next().value! : "mixed";
}

/** T3's summarizeToolGroup: the two leading kinds of step, then a count of the rest. */
export function summarize(items: readonly PanelItem[]): string {
  const tools = items.filter((item) => item.type !== "reasoning");

  if (tools.length === 0) return items.length === 1 ? "Thought" : `Thought (×${items.length})`;

  const byAction = new Map<ToolAction, PanelItem[]>();

  for (const item of tools) {
    const action = toolAction(item);
    byAction.set(action, [...(byAction.get(action) ?? []), item]);
  }

  const groups = [...byAction].map(([action, members], index) => ({ action, members, index, priority: priority(action) }));
  const selected = [...groups]
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .slice(0, 2)
    .sort((a, b) => a.index - b.index);
  const labels = selected.map(({ action, members }) => actionLabel(action, actionCount(action, members)));
  const remaining = tools.length - selected.reduce((count, group) => count + group.members.length, 0);

  if (remaining > 0) labels.push(plural(remaining, "Performed", "other action", "other actions"));

  return joinClauses(labels.map((label, index) => (index === 0 ? label : label.charAt(0).toLowerCase() + label.slice(1))));
}

function priority(action: ToolAction): number {
  if (action === "command" || action === "edit") return 0;

  return action === "other" ? 2 : 1;
}

/** Edits and reads count distinct files, as T3 counts them; anything else counts steps. */
function actionCount(action: ToolAction, items: readonly PanelItem[]): number {
  if (action !== "edit" && action !== "read") return items.length;

  const files = new Set<string>();
  let withoutFiles = 0;

  for (const item of items) {
    const paths = action === "edit" ? editedFiles(item) : readFile(item);

    if (paths.length === 0) withoutFiles += 1;

    for (const path of paths) files.add(path);
  }

  return files.size + withoutFiles;
}

function editedFiles(item: PanelItem): string[] {
  const paths = (item.changes ?? []).flatMap((change) => {
    const path = change.path ?? change.fileName;

    return path === undefined ? [] : [path];
  });

  return paths.length > 0 ? paths : item.fileName === undefined ? [] : [item.fileName];
}

function readFile(item: PanelItem): string[] {
  try {
    // SAFETY: a dynamic tool's input is the JSON object main pretty-printed; only its path keys are read.
    const input = JSON.parse(item.toolInput ?? "{}") as Record<string, unknown>;
    const path = input.file_path ?? input.filePath ?? input.path;

    return typeof path === "string" ? [path] : [];
  } catch {
    return [];
  }
}

function actionLabel(action: ToolAction, count: number): string {
  switch (action) {
    case "command":
      return plural(count, "Ran", "command", "commands");
    case "edit":
      return plural(count, "Changed", "file", "files");
    case "read":
      return plural(count, "Read", "file", "files");
    case "code-search":
      return plural(count, "Searched code", "time", "times");
    case "search":
      return plural(count, "Searched the web", "time", "times");
    case "other":
      return plural(count, "Used", "tool", "tools");
  }
}

function plural(count: number, verb: string, one: string, other: string): string {
  return `${verb} ${count} ${count === 1 ? one : other}`;
}

function joinClauses(items: readonly string[]): string {
  if (items.length < 2) return items[0] ?? "";

  if (items.length === 2) return `${items[0]} and ${items[1]}`;

  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
}
