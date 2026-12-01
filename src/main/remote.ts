import { randomUUID } from "node:crypto";
import type {
  PanelCommand,
  PanelCreateReply,
  PanelDraft,
  PanelDraftCommand,
  PanelDraftReply,
  PanelFailure,
  PanelItem,
  PanelItemRef,
  PanelItemReply,
  PanelMessage,
  PanelModel,
  PanelModelOptionDescriptor,
  PanelModelProvider,
  PanelModelSelection,
  PanelModelsReply,
  PanelProject,
  PanelQuestion,
  PanelReply,
  PanelRow,
  PanelRun,
  PanelRuntimeRequest,
  PanelThread,
  PanelTodoStep,
  PanelView,
} from "../shared/panel";
import type { Machine, SidebarThread, ThreadRef, ThreadState } from "../shared/types";
import { draftTitle } from "./draft";
import { McpAuthExpiredError, McpToolError, openMcp, type ToolArguments } from "./mcp";
import { trimItem } from "./panel";
import { projectIcon, sortSidebar } from "./shell";
import type { T3Server } from "./t3";

// The user's other machines, reached through this PC's T3 server: T3 reaches a linked machine over its
// peer link, and the overlay reaches T3's /mcp endpoint with the session made for it. Reads are a remote
// thread's history, its list row and its state; writes are the actions /mcp can take, routed by
// environmentId. An approval has no /mcp call, so its card hands the thread to T3.
//
// Wire types below are the slices of the tools' results this client reads
// (packages/contracts/src/orchestratorMcp.ts, project.ts). Only the fields the sidebar and the panel
// draw are typed, so a nightly's new field arrives as absent rather than as a type error.

interface WireLink {
  environmentId: string;
  label: string;
  status: string;
}

interface WireLinks {
  links: WireLink[];
}

interface WireThread {
  threadId: string;
  projectId: string;
  title: string;
  status: string;
  settled: boolean;
  snoozed: boolean;
  updatedAt: string;
  relationshipToParent: string | null;
}

interface WireThreadList {
  threads: WireThread[];
}

interface WireProject {
  id: string;
  title: string;
  workspaceRoot: string;
  faviconPath?: string | null;
  projectIcon?: { kind: string; name?: string; color?: string; text?: string; emoji?: string } | null;
}

interface WireProjectList {
  projects: WireProject[];
}

interface WireDetail {
  threadId: string;
  projectId: string;
  title: string;
  status: string;
  activeRunId: string | null;
  pendingRequestCount: number;
}

interface WireRun {
  runId: string;
  status: string;
  startedAt: string | null;
  completedAt: string | null;
}

interface WireItem {
  position: number;
  itemId: string;
  type: string;
  status: string;
  title: string | null;
  text: string | null;
  textTruncated: boolean;
  runId: string | null;
  subagentId?: string;
}

/** `t3_thread_read`: without a position it answers the newest page, oldest row first. */
interface WireHistory {
  thread: WireDetail;
  recentRuns: WireRun[];
  items: WireItem[];
  nextPosition: number | null;
  hasMore: boolean;
  /** The first row of this page; rows before it are read with `beforePosition`. */
  earlierPosition: number | null;
}

interface WirePendingList {
  requestIds: string[];
}

interface WireQuestion {
  id: string;
  header: string;
  question: string;
  options: { label: string; description: string; value?: string }[];
  multiSelect?: boolean;
  allowCustomAnswer?: boolean;
  initialAnswer?: string;
}

interface WirePendingRead {
  requestId: string;
  questions: WireQuestion[];
}

/** One option a model declares in `orchestrator_capabilities`, e.g. its reasoning effort. */
interface WireCapabilityOption {
  id: string;
  values?: (string | boolean)[];
  default?: string | boolean;
}

interface WireCapabilityModel {
  id: string;
  label?: string;
  options?: WireCapabilityOption[];
  favorite?: boolean;
}

interface WireCapabilityProvider {
  providerInstanceId: string;
  /** The provider's driver kind, e.g. "codex". */
  driverKind?: string;
  displayName?: string;
  models: WireCapabilityModel[];
  /** The permission modes the provider supports; absent means every one. */
  runtimeModes?: string[];
  /** Why the provider cannot run a thread there; empty when it can. */
  constraints: string[];
}

/** `orchestrator_capabilities` on one machine: what a thread there can run, and the session's own defaults. */
interface WireCapabilities {
  inheritedProviderInstanceId?: string | null;
  inheritedModel?: string | null;
  inheritedOptions?: { id: string; value: string | boolean }[];
  runtimeMode?: string;
  providers: WireCapabilityProvider[];
}

/** A `dynamic_tool` row's text: the call, as T3 renders it into the read (orchestratorMcp.ts). */
interface WireToolText {
  toolName?: string;
  input?: WireJson;
  output?: WireJson;
}

/** Any JSON value a tool row carries. */
type WireJson = string | number | boolean | null | WireJson[] | { [key: string]: WireJson };

interface WireSearchResult {
  fileName?: string;
  line?: number;
}

/** A `file_search` or `web_search` row's text. */
interface WireSearchText {
  pattern?: string;
  patterns?: string[];
  results?: WireSearchResult[];
}

/** `t3_thread_launch`'s answer: the thread it made. */
interface WireLaunch {
  threadId: string;
}

/** T3 has no push for another machine: its lists and the open thread are read on a timer. */
const IDLE_MS = 20_000;

/** While the open remote thread has an active run, its reply streams into the panel. */
const ACTIVE_MS = 2_000;

/** T3's largest page, for a thread read and for the sidebar's thread list. */
const MAX_LIMIT = 100;

/** A later read of the open thread re-reads only its newest rows, which change while its run streams. */
const TAIL_LIMIT = 30;

/** T3's largest `maxCharsPerItem`, so a long message arrives whole. */
const MAX_CHARS = 20_000;

/** A long thread is paged back from its newest rows; rows past this many pages are left out. */
const MAX_PAGES = 10;

/** Every links read probes each machine, so it is not asked on every poll. */
const LINK_REFRESH_MS = 60_000;

/** The permission mode T3 starts a thread in when nothing names one (providerPolicy.ts, DEFAULT_RUNTIME_MODE). */
const T3_DEFAULT_RUNTIME_MODE = "full-access";

/** The remote draft's "No project": `t3_thread_launch` makes a scratch folder for it on that machine. */
const REMOTE_SCRATCH = "remote:scratch";

const WORKING_STATUSES = ["preparing", "queued", "starting", "running", "waiting"];

const WORKING = new Set(WORKING_STATUSES);

export interface RemoteOptions {
  server: T3Server;
  /** The MCP session this machine minted for `/mcp`; it reaches no other URL. */
  token: string;
  /** Every linked machine, reachable or not, for the logo tooltip's note. */
  onMachines: (machines: Machine[]) => void;
  /** The other machines' thread rows; this PC's own rows come from the shell stream. */
  onThreads: (threads: SidebarThread[]) => void;
  /** The open remote thread: its history, and whether T3 could read it. */
  onPanel: (message: PanelMessage) => void;
  onAuthExpired: () => void;
}

/** The draft's create command, aimed at another machine. */
export type RemoteLaunch = Extract<PanelDraftCommand, { type: "create" }> & { environmentId: string };

export interface Remote {
  /** The new panel target. A remote thread is read and polled; another target stops that. */
  setTarget(target: ThreadRef | null): void;
  /** Polling pauses while the overlay is hidden, and resumes when it shows. */
  setVisible(visible: boolean): void;
  /** A composer or request-card action on the open remote thread, through `/mcp`. */
  command(command: PanelCommand): Promise<PanelReply | PanelItemReply>;
  /** Settle or snooze a remote thread from its sidebar menu. */
  organize(thread: ThreadRef, action: "settle" | "snooze", snoozedUntil?: string): Promise<void>;
  /** The new-thread draft on another machine: its projects, its default model and mode. */
  readDraft(environmentId: string): Promise<PanelDraftReply>;
  /** The providers and models a new thread on that machine can run. */
  catalog(environmentId: string): Promise<PanelModelsReply>;
  /** Starts the draft's thread there, with its first message. */
  launch(input: RemoteLaunch): Promise<PanelCreateReply>;
  stop(): void;
}

/** The open remote thread: its last read, folded over the reads before it. */
interface OpenThread {
  target: ThreadRef;
  thread: PanelThread;
  runs: PanelRun[];
  rows: PanelRow[];
  /** The newest row T3 has sent; the pending cards go after it. */
  lastPosition: number;
  /** Whether the newest page has been read; later reads only re-read the tail. */
  loaded: boolean;
  activeRunId: string | null;
  pendingRequestCount: number;
  /** The questions `t3_pending_request` lists for this thread, in its order. */
  questions: WirePendingRead[];
  /** Whether the thread also waits on an approval, which no `/mcp` call can answer. */
  approval: boolean;
}

/** One poll loop: its timer, whether a read is in flight, and whether another run was requested mid-flight. */
interface Loop {
  timer: NodeJS.Timeout | null;
  running: boolean;
  rerun: boolean;
}

export function startRemote(options: RemoteOptions): Remote {
  const mcp = openMcp(options.server, options.token);
  const projects = new Map<string, Map<string, WireProject>>();
  const machines = new Map<string, Machine>();
  /** Each machine's rows as its last list read answered, so one slow machine does not hold up the rest. */
  const rowsByMachine = new Map<string, SidebarThread[]>();
  /** Each machine's providers for its new-thread draft, read once. */
  const catalogs = new Map<string, PanelModelProvider[]>();
  let open: OpenThread | null = null;
  let visible = true;
  let stopped = false;
  // The sidebar's lists and the open thread poll apart: a slow machine's list never delays a reply.
  const listLoop: Loop = { timer: null, running: false, rerun: false };
  const openLoop: Loop = { timer: null, running: false, rerun: false };
  let linksAt = 0;
  let published = "";

  function schedule(loop: Loop, run: () => Promise<void>, delayMs: number) {
    if (stopped || !visible) return;

    if (loop.running) {
      if (delayMs === 0) loop.rerun = true;

      return;
    }

    if (loop.timer !== null) clearTimeout(loop.timer);
    loop.timer = setTimeout(() => void run(), delayMs);
  }

  function cancel(loop: Loop) {
    if (loop.timer !== null) clearTimeout(loop.timer);
    loop.timer = null;
    loop.rerun = false;
  }

  const scheduleList = (delayMs: number) => schedule(listLoop, pollList, delayMs);

  const scheduleOpen = (delayMs: number) => schedule(openLoop, pollOpen, delayMs);

  function reportFailure(error: Error, what: string) {
    if (error instanceof McpAuthExpiredError) {
      if (!stopped) options.onAuthExpired();

      return;
    }

    console.warn(`[remote] ${what} failed`, error);
    linksAt = 0;
  }

  async function pollList() {
    listLoop.timer = null;

    if (stopped || !visible) return;

    if (listLoop.running) {
      // A read outlived its interval: look again shortly rather than stacking another one on it.
      scheduleList(ACTIVE_MS);

      return;
    }

    listLoop.running = true;
    listLoop.rerun = false;

    try {
      await readLinks();
      await readThreads();
    } catch (error) {
      reportFailure(error instanceof Error ? error : new Error(String(error)), "listing");
    } finally {
      listLoop.running = false;
    }

    const rerunList = listLoop.rerun;
    listLoop.rerun = false;
    scheduleList(rerunList ? 0 : IDLE_MS);
  }

  async function pollOpen() {
    openLoop.timer = null;

    if (stopped || !visible || open === null) return;

    if (openLoop.running) {
      openLoop.rerun = true;

      return;
    }

    openLoop.running = true;
    openLoop.rerun = false;
    let active = false;

    try {
      active = await readOpenThread();
    } finally {
      openLoop.running = false;
    }

    const rerunOpen = openLoop.rerun;
    openLoop.rerun = false;

    if (open !== null) scheduleOpen(rerunOpen ? 0 : active ? ACTIVE_MS : IDLE_MS);
  }

  /** Every links read probes each machine, so it runs on start, after a failure and once a minute. */
  async function readLinks() {
    if (Date.now() - linksAt < LINK_REFRESH_MS) return;

    linksAt = Date.now();
    const result = await mcp.callTool<WireLinks>("t3_environment_links");
    // The endpoint's own machine is not one of "the other machines", and its rows come from /ws.
    const linked = result.links.filter((link) => link.environmentId !== options.server.environmentId);

    const changed =
      linked.length !== machines.size ||
      linked.some((link) => {
        const machine = machines.get(link.environmentId);

        return machine === undefined || machine.label !== link.label || machine.reachable !== (link.status === "reachable");
      });

    machines.clear();

    for (const link of linked) {
      machines.set(link.environmentId, { environmentId: link.environmentId, label: link.label, reachable: link.status === "reachable" });
    }

    if (changed) options.onMachines([...machines.values()]);
  }

  /** Every reachable machine is listed at once; each one's rows show as soon as it answers. */
  async function readThreads() {
    const reachable = [...machines.values()].filter((machine) => machine.reachable);

    for (const environmentId of rowsByMachine.keys()) {
      if (!reachable.some((machine) => machine.environmentId === environmentId)) rowsByMachine.delete(environmentId);
    }

    publishRows();

    const results = await Promise.allSettled(
      reachable.map(async (machine) => {
        try {
          const rows = await listThreads(machine);

          if (stopped || machines.get(machine.environmentId)?.reachable !== true) return;
          rowsByMachine.set(machine.environmentId, rows);
        } catch (error) {
          // A machine that failed shows no rows until it answers again, as it did before this read.
          rowsByMachine.delete(machine.environmentId);

          throw error;
        } finally {
          if (!stopped) publishRows();
        }
      }),
    );

    let expired: McpAuthExpiredError | null = null;

    for (const [index, result] of results.entries()) {
      if (result.status === "fulfilled") continue;

      if (result.reason instanceof McpAuthExpiredError) {
        expired ??= result.reason;
        continue;
      }

      // The link answered a moment ago; the next links read decides whether it still does.
      console.warn(`[remote] listing ${reachable[index]?.label ?? "a machine"} failed`, result.reason);
      linksAt = 0;
    }

    if (expired !== null) throw expired;
  }

  function publishRows() {
    publish(sortSidebar([...rowsByMachine.values()].flat()));
  }

  /**
   * The rows of one machine, filtered as T3's own sidebar filters them. Two filtered lists stand in for
   * one long one: the unsettled threads, and the working ones, which T3 lists even when settled.
   */
  async function listThreads(machine: Machine): Promise<SidebarThread[]> {
    const base: ToolArguments = { environmentId: machine.environmentId, allProjects: true, includeSubagents: false, limit: MAX_LIMIT };

    const [projects, unsettled, working] = await Promise.all([
      projectsOf(machine.environmentId),
      mcp.callTool<WireThreadList>("t3_thread_list", { ...base, settled: false }),
      mcp.callTool<WireThreadList>("t3_thread_list", { ...base, statuses: WORKING_STATUSES }),
    ]);

    const threads = new Map<string, WireThread>();

    for (const thread of [...unsettled.threads, ...working.threads]) threads.set(thread.threadId, thread);

    return [...threads.values()].flatMap((thread) => {
      if (thread.relationshipToParent === "subagent") return [];

      const state = stateOf(thread);

      // T3's sidebar keeps what still wants attention; a closed remote thread carries no pin order
      // and no icon of its own here, so it has nothing left to show.
      if (state !== "working" && (thread.settled || thread.snoozed || state === "idle")) return [];

      const project = projects.get(thread.projectId);

      return [
        {
          environmentId: machine.environmentId,
          threadId: thread.threadId,
          title: thread.title,
          projectId: thread.projectId,
          projectName: project?.title ?? "",
          icon: projectIcon(project, undefined),
          environmentLabel: machine.label,
          state,
          pinned: false,
          pinOrder: null,
          updatedAt: thread.updatedAt,
        },
      ];
    });
  }

  /** A remote thread's state, from its run status and, for the open one, its pending requests. */
  function stateOf(thread: WireThread): ThreadState {
    // Which request is waiting is only known for the open thread: its pending read tells a question
    // from an approval, while a closed one shows the attention badge without the distinction.
    if (open !== null && open.target.threadId === thread.threadId && open.pendingRequestCount > 0) {
      return open.approval ? "approval" : "input";
    }

    return runState(thread.status);
  }

  async function projectsOf(environmentId: string): Promise<Map<string, WireProject>> {
    const cached = projects.get(environmentId);

    if (cached !== undefined) return cached;

    // Projects change rarely, so one read serves every poll: a new project's icon arrives on restart.
    const result = await mcp.callTool<WireProjectList>("t3_project_list", { environmentId, limit: MAX_LIMIT });
    const listed = new Map(result.projects.map((project) => [project.id, project]));

    projects.set(environmentId, listed);

    return listed;
  }

  /** Reads the open thread and pushes it to the panel. Returns whether its run is still going. */
  async function readOpenThread(): Promise<boolean> {
    const current = open;

    if (current === null) return false;

    try {
      // Rows at or before this position are already in the panel; a first read has none.
      const known = current.loaded ? current.lastPosition : -1;
      // The first read is the newest page; later ones re-read the tail, where a streaming row changes.
      const result = await read(current, current.loaded ? TAIL_LIMIT : MAX_LIMIT, null);

      if (open !== current) return false;

      absorb(current, result);
      current.loaded = true;
      await readPending(current);

      if (open !== current) return false;

      // The newest rows show at once; older ones follow as their pages arrive.
      pushView(current);
      options.onPanel({ kind: "status", status: "live" });

      // T3 sizes a page by its bytes, not only by `limit`: a page of long rows holds a few of them. The
      // first read pages back through the history, and a later one through any rows that arrived since.
      let earlier = result.earlierPosition;

      for (let page = 1; earlier !== null && earlier > known + 1 && page < MAX_PAGES; page += 1) {
        const before = await read(current, MAX_LIMIT, earlier);

        if (open !== current) return false;

        if (before.items.length === 0) break;

        absorb(current, before);
        earlier = before.earlierPosition;
        pushView(current);
      }

      return current.activeRunId !== null;
    } catch (error) {
      reportFailure(error instanceof Error ? error : new Error(String(error)), "reading the open thread");

      // The panel keeps the history it has; an empty one says why it is empty.
      if (!(error instanceof McpAuthExpiredError) && !current.loaded && open === current) {
        options.onPanel({ kind: "status", status: "ended", reason: error instanceof Error ? error.message : String(error) });
      }

      return false;
    }
  }

  function pushView(current: OpenThread) {
    options.onPanel({ kind: "snapshot", threadId: current.target.threadId, view: viewOf(current), sequence: null });
  }

  /**
   * Every item, tool calls included, so a remote timeline draws the rows a local one does: the newest
   * page, or the page before `beforePosition`.
   */
  function read(thread: OpenThread, limit: number, beforePosition: number | null): Promise<WireHistory> {
    const args: ToolArguments = {
      environmentId: thread.target.environmentId,
      threadId: thread.target.threadId,
      view: "activity",
      limit,
      runLimit: 50,
      maxCharsPerItem: MAX_CHARS,
    };

    if (beforePosition !== null) args.beforePosition = beforePosition;

    return mcp.callTool<WireHistory>("t3_thread_read", args);
  }

  /**
   * T3 lists only questions, never approvals, so a count above the listed questions is an approval.
   * A listed question can be answered between the list and the read; that one is skipped.
   */
  async function readPending(current: OpenThread) {
    const listed =
      current.pendingRequestCount > 0
        ? await mcp.callTool<WirePendingList>("t3_pending_request", {
            environmentId: current.target.environmentId,
            threadId: current.target.threadId,
            action: "list",
          })
        : { requestIds: [] };

    const reads = await Promise.all(
      listed.requestIds.map(async (requestId) => {
        try {
          return await mcp.callTool<WirePendingRead>("t3_pending_request", {
            environmentId: current.target.environmentId,
            threadId: current.target.threadId,
            action: "read",
            requestId,
          });
        } catch (error) {
          if (error instanceof McpAuthExpiredError) throw error;

          console.warn(`[remote] reading request ${requestId} failed`, error);

          return null;
        }
      }),
    );

    if (open !== current) return;

    current.questions = reads.filter((read) => read !== null);
    current.approval = current.pendingRequestCount > listed.requestIds.length;
  }

  function absorb(current: OpenThread, result: WireHistory) {
    const detail = result.thread;

    current.thread = {
      id: detail.threadId,
      projectId: detail.projectId,
      title: detail.title,
      modelSelection: null,
      // Another machine's permission and plan mode are T3's to change there, not the overlay's.
      runtimeMode: null,
      interactionMode: null,
    };
    current.runs = result.recentRuns.map((run) => ({
      id: run.runId,
      status: run.status,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
    }));
    current.activeRunId = detail.activeRunId;
    current.pendingRequestCount = detail.pendingRequestCount;

    const rows = new Map(current.rows.map((row) => [row.sourceItemId, row]));

    for (const raw of result.items) {
      const row = rowOf(raw);

      if (row !== null) rows.set(row.sourceItemId, row);
    }

    current.rows = [...rows.values()].sort((left, right) => left.position - right.position);
    current.lastPosition = Math.max(current.lastPosition, ...result.items.map((raw) => raw.position));
  }

  function publish(next: SidebarThread[]) {
    const key = JSON.stringify(next);

    // A poll that found nothing new must not redraw the sidebar.
    if (key === published) return;
    published = key;
    options.onThreads(next);
  }

  function refuse(reason: string): PanelFailure {
    return { ok: false, error: reason };
  }

  /** A failed `/mcp` action as the panel shows it. T3's refusal keeps its own message. */
  function failureOf(error: Error, what: string): PanelFailure {
    if (error instanceof McpAuthExpiredError) {
      if (!stopped) options.onAuthExpired();

      return refuse("This PC's T3 no longer accepts the remote session");
    }

    console.warn(`[remote] ${what} failed`, error);

    if (error instanceof McpToolError) {
      const refusal = error.code === "runtime_mode_escalation_denied" || error.code === "capability_denied";

      if (!refusal) return refuse(error.detail);

      // Only the ceiling is the tray's to lift; a capability T3 withholds from every session is not.
      return error.code === "runtime_mode_escalation_denied"
        ? { ok: false, error: error.detail, refusal: true, grant: true }
        : { ok: false, error: error.detail, refusal: true };
    }

    return refuse(error.message);
  }

  /** A composer or request-card action on the open remote thread. */
  async function command(next: PanelCommand): Promise<PanelReply | PanelItemReply> {
    const current = open;

    if (current === null) return refuse("No thread is open");
    const { environmentId, threadId } = current.target;

    try {
      switch (next.type) {
        case "send": {
          const text = next.text.trim();

          if (text === "") return refuse("Write a message first");

          // T3's own rule: `auto` starts an idle thread, `queue` always waits behind the active run.
          await mcp.callTool("t3_thread_send", {
            environmentId,
            threadId,
            message: text,
            mode: next.queue ? "queue" : "auto",
          });
          scheduleOpen(0);

          return { ok: true };
        }

        case "stop": {
          // The read's active run when it has one; without it T3 interrupts the newest running turn, so
          // a run that started since the last read stops too.
          const args: ToolArguments = { environmentId, threadId };

          if (current.activeRunId !== null) args.runId = current.activeRunId;

          await mcp.callTool("t3_thread_interrupt", args);
          scheduleOpen(0);

          return { ok: true };
        }

        case "answer":
          await mcp.callTool("t3_pending_request", {
            environmentId,
            threadId,
            action: "respond",
            requestId: next.requestId,
            answers: next.answers,
          });
          scheduleOpen(0);

          return { ok: true };
        case "respond":
          return refuse("Approve this in T3 Code");
        case "turnItem": {
          // The expanded row's full text, as the local panel fetches it from `getTurnItem`.
          const result = await mcp.callTool<WireHistory>("t3_thread_read", {
            environmentId,
            threadId,
            itemId: next.itemId,
            view: "activity",
            textOffset: 0,
            limit: 1,
            runLimit: 1,
            maxCharsPerItem: MAX_CHARS,
          });

          const item = result.items.flatMap((raw) => rowOf(raw) ?? []).find((row) => row.item.id === next.itemId)?.item;

          return item === undefined ? refuse("T3 has no such turn item") : { ok: true, item };
        }

        default:
          // The rest are the local socket's: T3's /mcp takes a send, a stop and an answer.
          return refuse("This action is not available on another machine");
      }
    } catch (error) {
      return failureOf(error instanceof Error ? error : new Error(String(error)), `${next.type} on ${threadId}`);
    }
  }

  async function organize(thread: ThreadRef, action: "settle" | "snooze", snoozedUntil?: string) {
    const args: ToolArguments = { environmentId: thread.environmentId, threadId: thread.threadId, action };

    if (snoozedUntil !== undefined) args.snoozedUntil = snoozedUntil;

    await mcp.callTool("t3_thread_organize", args);
    // The row leaves, or the snooze hides it, on the next list read.
    scheduleList(0);
  }

  /** The providers a thread there can run: those T3 names no constraint for, with a model to pick. */
  function catalogOf(environmentId: string, capabilities: WireCapabilities): PanelModelProvider[] {
    const providers = capabilities.providers.flatMap((provider) => {
      if (provider.constraints.length > 0 || provider.models.length === 0) return [];

      const entry: PanelModelProvider = {
        instanceId: provider.providerInstanceId,
        displayName: provider.displayName ?? provider.providerInstanceId,
        // `t3_thread_launch` takes a plan mode for every provider.
        showInteractionModeToggle: true,
        supportedRuntimeModes: provider.runtimeModes ?? [],
        models: provider.models.map(modelOf),
        // Neither `/mcp` nor this socket reads that machine's commands or skills.
        commands: [],
        skills: [],
      };

      if (provider.driverKind !== undefined) entry.driver = provider.driverKind;

      return [entry];
    });

    catalogs.set(environmentId, providers);

    return providers;
  }

  async function capabilitiesOf(environmentId: string): Promise<WireCapabilities> {
    return mcp.callTool<WireCapabilities>("orchestrator_capabilities", { environmentId });
  }

  async function catalog(environmentId: string): Promise<PanelModelsReply> {
    try {
      const providers = catalogs.get(environmentId) ?? catalogOf(environmentId, await capabilitiesOf(environmentId));

      return { ok: true, providers, policy: null };
    } catch (error) {
      return failureOf(error instanceof Error ? error : new Error(String(error)), "reading the models");
    }
  }

  async function readDraft(environmentId: string): Promise<PanelDraftReply> {
    try {
      const [listed, capabilities] = await Promise.all([projectsOf(environmentId), capabilitiesOf(environmentId)]);
      const providers = catalogOf(environmentId, capabilities);
      const runtimeMode = capabilities.runtimeMode ?? T3_DEFAULT_RUNTIME_MODE;

      const projects: PanelProject[] = [...listed.values()].map((project) => ({
        projectId: project.id,
        title: project.title,
        icon: projectIcon(project, undefined),
        scratch: false,
        defaultModelSelection: null,
        defaultRuntimeMode: runtimeMode,
      }));

      projects.push({
        projectId: REMOTE_SCRATCH,
        title: "No project",
        icon: projectIcon(undefined, undefined),
        scratch: true,
        defaultModelSelection: null,
        defaultRuntimeMode: runtimeMode,
      });

      // The newest thread's project there, as this PC's draft starts in its own newest one.
      const newest = [...(rowsByMachine.get(environmentId) ?? [])]
        .filter((row) => listed.has(row.projectId))
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))[0];

      const draft: PanelDraft = {
        projects,
        defaultProjectId: newest?.projectId ?? projects[0]?.projectId ?? null,
        defaultModelSelection: defaultModelOf(capabilities, providers),
        defaultRuntimeMode: runtimeMode,
        // Uploads go to this PC's server, which `/mcp` cannot hand to another machine's thread.
        attachmentUploads: null,
        // Dictation is transcribed here; only the text travels.
        voiceTranscription: options.server.voiceTranscription,
        environmentId,
        remote: true,
      };

      return { ok: true, draft };
    } catch (error) {
      return failureOf(error instanceof Error ? error : new Error(String(error)), "reading the draft");
    }
  }

  async function launch(input: RemoteLaunch): Promise<PanelCreateReply> {
    if (input.attachments.length > 0) return refuse("Attachments are not available on another machine");

    const text = input.text.trim();

    if (text === "") return refuse("Write a message first");

    const modelSelection: ToolArguments = { instanceId: input.modelSelection.instanceId, model: input.modelSelection.model };
    const modelOptions = input.modelSelection.options ?? [];

    // `t3_thread_launch` takes a model's options as one record, by option id.
    if (modelOptions.length > 0) modelSelection.options = Object.fromEntries(modelOptions.map((option) => [option.id, option.value]));

    const args: ToolArguments = {
      environmentId: input.environmentId,
      title: draftTitle(text, []),
      // T3 names the thread from its first message, as this PC's draft does.
      generateTitle: true,
      message: text,
      runtimeMode: input.runtimeMode,
      interactionMode: input.interactionMode,
      clientRequestId: randomUUID(),
      modelSelection,
    };

    if (input.projectId === REMOTE_SCRATCH) args.scratch = true;
    else args.projectId = input.projectId;

    try {
      const result = await mcp.callTool<WireLaunch>("t3_thread_launch", args);

      // The new thread's row arrives with the next list read.
      scheduleList(0);

      return { ok: true, threadId: result.threadId };
    } catch (error) {
      return failureOf(error instanceof Error ? error : new Error(String(error)), "starting a thread");
    }
  }

  function setTarget(target: ThreadRef | null) {
    const next = target !== null && target.environmentId !== options.server.environmentId ? target : null;

    if (sameTarget(open?.target ?? null, next)) return;

    // A local thread or a closed panel stops the read; the rows and the note keep their poll.
    open =
      next === null
        ? null
        : {
            target: next,
            thread: { id: next.threadId, projectId: "", title: "", modelSelection: null, runtimeMode: null, interactionMode: null },
            runs: [],
            rows: [],
            lastPosition: -1,
            loaded: false,
            activeRunId: null,
            pendingRequestCount: 0,
            questions: [],
            approval: false,
          };

    if (next === null) {
      cancel(openLoop);

      return;
    }

    options.onPanel({ kind: "status", status: "connecting" });
    scheduleOpen(0);
  }

  function setVisible(next: boolean) {
    if (visible === next) return;

    visible = next;

    if (next) {
      scheduleList(0);
      scheduleOpen(0);
    } else {
      cancel(listLoop);
      cancel(openLoop);
    }
  }

  function stop() {
    stopped = true;
    open = null;
    cancel(listLoop);
    cancel(openLoop);
  }

  scheduleList(0);

  return { setTarget, setVisible, command, organize, readDraft, catalog, launch, stop };
}

/** One model there, with the options it declares; the composer's traits menu draws them. */
function modelOf(raw: WireCapabilityModel): PanelModel {
  return { slug: raw.id, name: raw.label ?? raw.id, options: (raw.options ?? []).flatMap(optionOf) };
}

function optionOf(raw: WireCapabilityOption): PanelModelOptionDescriptor[] {
  const values = raw.values ?? [];

  if (values.length === 0) return [];

  const label = optionLabel(raw.id);

  const fallback = raw.default;

  if (values.every((value) => value === true || value === false)) {
    return [{ type: "boolean", id: raw.id, label, currentValue: fallback === true || fallback === false ? fallback : undefined }];
  }

  return [
    {
      type: "select",
      id: raw.id,
      label,
      options: values.map((value) => ({ id: String(value), label: String(value), isDefault: value === raw.default })),
      currentValue: fallback === undefined || fallback === true || fallback === false ? undefined : fallback,
    },
  ];
}

/** `thought_level` or `fastMode` as a menu label: "Thought level", "Fast mode". */
function optionLabel(id: string): string {
  const words = id.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().trim();

  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The model a new thread there starts on: the session's inherited one where T3 names it, else the first
 * runnable provider's favorite, else its first model.
 */
function defaultModelOf(capabilities: WireCapabilities, providers: PanelModelProvider[]): PanelModelSelection | null {
  const inheritedProvider = capabilities.inheritedProviderInstanceId ?? null;
  const inheritedModel = capabilities.inheritedModel ?? null;

  if (inheritedProvider !== null && inheritedModel !== null && providers.some((provider) => provider.instanceId === inheritedProvider)) {
    const selection: PanelModelSelection = { instanceId: inheritedProvider, model: inheritedModel };
    const inheritedOptions = capabilities.inheritedOptions ?? [];

    if (inheritedOptions.length > 0) selection.options = inheritedOptions;

    return selection;
  }

  const first = providers[0];

  if (first === undefined) return null;

  const wire = capabilities.providers.find((provider) => provider.providerInstanceId === first.instanceId);
  const model = wire?.models.find((candidate) => candidate.favorite === true)?.id ?? first.models[0]?.slug;

  return model === undefined ? null : { instanceId: first.instanceId, model };
}

function sameTarget(left: ThreadRef | null, right: ThreadRef | null): boolean {
  if (left === null || right === null) return left === right;

  return left.environmentId === right.environmentId && left.threadId === right.threadId;
}

/** T3's run status as a sidebar state, as main/shell.ts maps the shell stream's. */
function runState(status: string): ThreadState {
  if (WORKING.has(status)) return "working";

  if (status === "failed" || status === "interrupted") return "failed";

  if (status === "completed") return "completed";

  return "idle";
}

/**
 * One activity item as a timeline row. The read renders each item as one `text`; the panel wants its
 * type's own fields, so each type's text is parsed back, and anything that does not parse stays readable.
 */
function rowOf(raw: WireItem): PanelRow | null {
  // Pending requests come from `t3_pending_request`, which can answer them; the read's copy cannot.
  if (raw.type === "approval_request" || raw.type === "user_input_request") return null;

  const text = raw.text === null ? undefined : raw.textTruncated ? `${raw.text}…` : raw.text;

  const item = trimItem({
    id: raw.itemId,
    type: raw.type,
    runId: raw.runId,
    nodeId: raw.subagentId ?? null,
    ordinal: raw.position,
    status: raw.status,
    title: raw.title ?? undefined,
  });

  if (item === null) return null;

  fillItem(item, raw, text);

  return { position: raw.position, sourceItemId: item.id, item };
}

/** Writes the fields the item's type draws, from the read's rendered text. */
function fillItem(item: PanelItem, raw: WireItem, text: string | undefined) {
  switch (raw.type) {
    case "user_message":
    case "assistant_message":
    case "reasoning":
      item.text = text;
      break;
    case "proposed_plan":
      item.markdown = text;
      break;
    case "command_execution":
      Object.assign(item, commandOf(text ?? ""));
      break;
    case "file_change":
      Object.assign(item, fileChangeOf(text ?? ""));
      break;
    case "dynamic_tool":
      Object.assign(item, dynamicToolOf(text ?? "", raw.title));
      break;
    case "file_search": {
      const parsed = parseText<WireSearchText>(text);
      item.pattern = parsed?.pattern ?? text;
      item.results = searchResultsOf(parsed?.results ?? []);
      break;
    }

    case "web_search": {
      const parsed = parseText<WireSearchText>(text);
      item.patterns = parsed?.patterns?.filter(Boolean) ?? (text === undefined ? [] : [text]);
      break;
    }

    case "todo_list":
      item.steps = stepsOf(text ?? "");
      break;
    case "subagent":
      if (raw.status === "completed") item.result = text;
      else item.progress = text;
      break;
    case "error":
      item.failure = { message: text };
      break;
    case "system_notice":
    case "run_interrupt_request":
    case "run_interrupt_result":
      item.message = text;
      break;
    case "compaction":
      item.summary = text;
      break;
    default:
      // A checkpoint, a notification or a nightly's new type keeps its common fields and its text.
      item.text = text;
      break;
  }
}

/**
 * A command row's text is `$ <command>`, then its output. Some agents add T3's run notes between them
 * ("Created At", "Command exited with code N", "Command output:"), which name the exit code too.
 */
function commandOf(text: string): Pick<PanelItem, "input" | "output" | "exitCode"> {
  const body = text.startsWith("$ ") ? text.slice(2) : text;
  const marker = body.indexOf("\nCommand output:\n");
  const notes = body.search(/\n(?:Created At|Completed At|Command exited with code) /);

  if (marker !== -1 || notes !== -1) {
    const end = [marker, notes].filter((index) => index !== -1).reduce((left, right) => Math.min(left, right));
    const code = /\nCommand exited with code (-?\d+)\./.exec(body)?.[1];

    return {
      input: body.slice(0, end),
      output: marker === -1 ? undefined : body.slice(marker + "\nCommand output:\n".length),
      exitCode: code === undefined ? undefined : Number(code),
    };
  }

  const newline = body.indexOf("\n");

  return newline === -1 ? { input: body } : { input: body.slice(0, newline), output: body.slice(newline + 1) };
}

/** A file change's text is its path, then either `+N -M` or the diff, whose lines are counted. */
function fileChangeOf(text: string): Pick<PanelItem, "fileName" | "additions" | "deletions"> {
  const [fileName = "", counts = "", ...rest] = text.split("\n");
  const stated = /^\+(\d+) -(\d+)$/.exec(counts);

  if (stated !== null) return { fileName, additions: Number(stated[1]), deletions: Number(stated[2]) };

  const lines = [counts, ...rest];
  const additions = lines.filter((line) => line.startsWith("+") && !line.startsWith("+++")).length;
  const deletions = lines.filter((line) => line.startsWith("-") && !line.startsWith("---")).length;

  return additions + deletions === 0 ? { fileName } : { fileName, additions, deletions };
}

/** A tool call's text is `{ toolName, input, output }`; text that is not that shows as the input. */
function dynamicToolOf(text: string, title: string | null): Pick<PanelItem, "toolName" | "toolInput" | "output"> {
  const parsed = parseText<WireToolText>(text);

  if (parsed === null) return { toolName: title ?? "Tool", toolInput: text };

  return {
    toolName: parsed.toolName ?? title ?? "Tool",
    toolInput: jsonText(parsed.input),
    output: jsonText(parsed.output),
  };
}

/** A todo list's text is one `[status] step` line per step. */
function stepsOf(text: string): PanelTodoStep[] {
  return text.split("\n").flatMap((line, index) => {
    const step = /^\[(\w+)\] (.*)$/.exec(line);

    return step === null ? [] : [{ id: String(index), status: step[1], text: step[2] }];
  });
}

/** A search's results, as the local row draws them: `file` or `file:line`. */
function searchResultsOf(results: WireSearchResult[]): string[] {
  return results
    .flatMap((result) => {
      if (result.fileName === undefined) return [];

      return [result.line === undefined ? result.fileName : `${result.fileName}:${result.line}`];
    })
    .slice(0, 50);
}

/**
 * The JSON a tool row's text renders. The read types it as plain text, so text that is not JSON, or not
 * an object, is null and the row shows the text itself.
 */
function parseText<T extends object>(text: string | undefined): T | null {
  if (text === undefined || !text.startsWith("{")) return null;

  try {
    const parsed: T | null = JSON.parse(text);

    return parsed;
  } catch {
    return null;
  }
}

/** A tool's input or output, pretty-printed as the local row shows it. */
function jsonText(value: WireJson | undefined): string | undefined {
  return value === undefined ? undefined : JSON.stringify(value, null, 2);
}

function viewOf(current: OpenThread): PanelView {
  // A thread read carries no attempts: a remote thread shows no subagent rows.
  const rows = [...current.rows, ...rowsOfPending(current)];

  return {
    thread: current.thread,
    runs: current.runs,
    attempts: [],
    runtimeRequests: requestsOfPending(current),
    rows,
    items: rows.map((row) => refOf(row.item)),
    queued: [],
    // A thread read carries no plan artifacts: its plan cards cannot implement one through `/mcp`.
    plans: [],
    // Another machine's thread is read-only here: T3 alone keeps its queue, uploads, dictation, live
    // command output and force stop, so the composer draws none of those controls. Its permission mode,
    // plan mode and model options are the same: this machine's server takes no such setting for it. Its
    // `/` and `@` menus are too: neither `/mcp` nor this socket searches that machine's files. Its images
    // and plans are read as text only: assets are not minted here, and no plan reference would travel.
    threadForceStop: false,
    attachmentUploads: null,
    voiceTranscription: false,
    commandOutputStreaming: false,
    modelTraits: false,
    composerMenus: false,
    planImplementation: false,
    imagePreviews: false,
  };
}

const approvalRequestId = (current: OpenThread) => `pending-approval:${current.target.threadId}`;

/** The requests `/mcp` lists are questions; a count above them is an approval T3 alone can answer. */
function requestsOfPending(current: OpenThread): PanelRuntimeRequest[] {
  const requests: PanelRuntimeRequest[] = current.questions.map((read) => ({
    id: read.requestId,
    kind: "user_input",
    status: "pending",
    responseCapability: { type: "" },
    remote: true,
  }));

  if (current.approval) {
    requests.push({
      id: approvalRequestId(current),
      kind: "",
      status: "pending",
      responseCapability: { type: "" },
      remote: true,
    });
  }

  return requests;
}

/** The cards go after the last row read; T3's own timeline draws them where the request happened. */
function rowsOfPending(current: OpenThread): PanelRow[] {
  let position = Math.max(current.lastPosition, ...current.rows.map((row) => row.position), -1) + 1;
  const rows: PanelRow[] = [];

  for (const read of current.questions) {
    const id = `pending:${read.requestId}`;

    rows.push({
      position,
      sourceItemId: id,
      item: {
        id,
        type: "user_input_request",
        runId: null,
        nodeId: null,
        ordinal: position,
        status: "pending",
        requestId: read.requestId,
        questions: read.questions.map(questionOf),
      },
    });
    position += 1;
  }

  if (current.approval) {
    const requestId = approvalRequestId(current);
    const id = `pending:${requestId}`;

    rows.push({
      position,
      sourceItemId: id,
      item: { id, type: "approval_request", runId: null, nodeId: null, ordinal: position, status: "pending", requestId },
    });
  }

  return rows;
}

function questionOf(raw: WireQuestion): PanelQuestion {
  return {
    id: raw.id,
    question: raw.question,
    header: raw.header,
    options: raw.options.map((option) => ({ label: option.label, description: option.description, value: option.value })),
    multiSelect: raw.multiSelect,
    allowCustomAnswer: raw.allowCustomAnswer,
    initialAnswer: raw.initialAnswer,
  };
}

function refOf(item: PanelItem): PanelItemRef {
  const ref: PanelItemRef = { id: item.id, type: item.type, runId: item.runId, nodeId: item.nodeId, ordinal: item.ordinal };

  if (item.inputIntent !== undefined) ref.inputIntent = item.inputIntent;

  return ref;
}
