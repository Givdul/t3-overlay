import { CircleDashed, Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import {
  NEW_THREAD,
  SIDEBAR_SLOT_HEIGHT,
  SIDEBAR_WIDTH,
  sameThread,
  sidebarHeight,
  threadKey,
  type OverlayState,
  type Side,
} from "../../shared/types";
import { FLARE_HEIGHT, NOTCH_HEIGHT, NOTCH_WIDTH, flarePaths, gripTone, type GripTone } from "../../shared/latch";
import { ProjectGlyph, StateBadge, threadTooltip } from "./ThreadIcon";
import { Tooltip, useTooltip, type TooltipContent } from "./Tooltip";
import { useSidebarHover } from "./useSidebarHover";

/** Matches the slots' duration-220. */
const SLIDE_MS = 220;

const button = "relative flex size-9 shrink-0 items-center justify-center rounded-md text-t3-muted hover:bg-t3-accent hover:text-t3-fg";

const pressable =
  "[transition:color_150ms_var(--default-transition-timing-function),background-color_150ms_var(--default-transition-timing-function),scale_160ms_var(--ease-out)] motion-safe:active:scale-96";

// The clip margin leaves room for the state badges, which hang 4px outside the button plus a 2px ring.
const slot =
  "flex shrink-0 flex-col overflow-clip [overflow-clip-margin:6px] transition-[height,opacity] duration-220 ease-out starting:h-0 starting:opacity-0 motion-reduce:transition-opacity";

const closing = "pointer-events-none h-0 opacity-0";

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

interface Presence<T> {
  key: string;
  item: T;
  /** Order of first appearance, the order the slots sit in the DOM. */
  seq: number;
  leftAt: number | null;
}

/**
 * Keeps an item that left mounted for one slide, at its old place, so its slot can close.
 * Slots stay in the DOM in the order they appeared and take their place through CSS `order`:
 * moving a node in the DOM would start its @starting-style entrance again.
 * `departedAt` is when the latest item left. It only moves forward, so unmounting a closed slot never changes it.
 */
function usePresence<T>(items: T[], keyOf: (item: T) => string) {
  const [seen, setSeen] = useState(items);
  const [departedAt, setDepartedAt] = useState(0);

  const [present, setPresent] = useState<Presence<T>[]>(() =>
    items.map((item, seq) => ({ key: keyOf(item), item, seq, leftAt: null })),
  );

  if (items.length !== seen.length || items.some((item, index) => item !== seen[index])) {
    const now = performance.now();
    const next = arrive(present, items, keyOf, reducedMotion() ? null : now);

    setSeen(items);
    setPresent(next);

    if (next.some(({ leftAt }) => leftAt === now)) setDepartedAt(now);
  }

  useEffect(() => {
    const left = present.flatMap(({ leftAt }) => (leftAt === null ? [] : [leftAt]));

    if (left.length === 0) return;

    const timer = setTimeout(
      () => setPresent((list) => list.filter(({ leftAt }) => leftAt === null || performance.now() - leftAt < SLIDE_MS)),
      Math.min(...left) + SLIDE_MS - performance.now(),
    );

    return () => clearTimeout(timer);
  }, [present]);

  const slots = present
    .map(({ key, item, seq, leftAt }, order) => ({ key, item, seq, order, leaving: leftAt !== null }))
    .toSorted((a, b) => a.seq - b.seq);

  return { slots, departedAt };
}

/** @param now Null drops items that left at once. */
function arrive<T>(present: Presence<T>[], items: T[], keyOf: (item: T) => string, now: number | null): Presence<T>[] {
  const previous = new Map(present.map((entry) => [entry.key, entry]));
  let seq = Math.max(-1, ...present.map((entry) => entry.seq)) + 1;

  const next: Presence<T>[] = items.map((item) => {
    const key = keyOf(item);

    return { key, item, seq: previous.get(key)?.seq ?? seq++, leftAt: null };
  });

  if (now === null) return next;
  const has = (key: string) => next.some((entry) => entry.key === key);
  present.forEach((entry, index) => {
    if (has(entry.key)) return;
    const before = present.slice(0, index).findLast((earlier) => has(earlier.key));
    const at = before ? next.findIndex((other) => other.key === before.key) + 1 : 0;
    next.splice(at, 0, { ...entry, leftAt: entry.leftAt ?? now });
  });

  return next;
}

/** T3 Code's wordmark, copied from its apps/web/src/components/T3Wordmark.tsx. */
function T3Wordmark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="15.5309 37 94.3941 56.96" xmlns="http://www.w3.org/2000/svg" aria-label="T3">
      <path
        fill="currentColor"
        d="M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z"
      />
    </svg>
  );
}

/** Starts a move drag; main ignores it while the position is locked. */
function startMove(event: MouseEvent) {
  if (event.button !== 0) return;
  window.overlay.dragStart("move");
  window.addEventListener("mouseup", () => window.overlay.dragEnd(), { once: true });
}

/**
 * A concave shoulder of the **Latched** silhouette, above or below the body. Drawn for a right-edge latch
 * and mirrored for the left; its stroke continues the body's inner border and stops at the screen edge.
 */
function Flare({ edge, width, at }: { edge: Side; width: number; at: "top" | "bottom" }) {
  const { fill, stroke } = flarePaths(width);
  const flip = `${edge === "left" ? "-scale-x-100" : ""} ${at === "bottom" ? "-scale-y-100" : ""}`;
  // Span the parent's border box so the curve meets its 1px inner border with no step.
  const span = edge === "right" ? "-left-px right-0" : "left-0 -right-px";

  return (
    <svg
      aria-hidden
      className={`absolute overflow-visible ${span} ${at === "top" ? "bottom-full" : "top-full"} ${flip}`}
      width={width}
      height={FLARE_HEIGHT}
      viewBox={`0 0 ${width} ${FLARE_HEIGHT}`}
      preserveAspectRatio="none"
    >
      <path d={fill} className="fill-t3-sidebar" />
      <path d={stroke} fill="none" className="stroke-t3-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

const GRIP: Record<GripTone, string> = {
  failed: "bg-[var(--t3-error-foreground)]",
  attention: "bg-[var(--t3-warning-foreground)]",
  working: "grip-pulse bg-[var(--t3-info-foreground)]",
  unread: "bg-[var(--t3-info-foreground)]",
  idle: "bg-t3-muted/60",
  offline: "bg-t3-muted/25",
};

/** The collapsed notch: one grip line in the most urgent state's color. Dragging it moves the sidebar. */
function Notch({ state }: { state: OverlayState }) {
  const tone = gripTone(state);

  return (
    <div
      role="presentation"
      className={`flex h-full items-center justify-center transition-opacity duration-150 starting:opacity-0 ${state.locked ? "cursor-default" : "cursor-grab active:cursor-grabbing"}`}
      onMouseDown={startMove}
    >
      <span className={`h-7 w-[3px] rounded-full transition-colors ${GRIP[tone]}`} />
    </div>
  );
}

/** A thin strip on the sidebar's edge that resizes the thread list. */
function SidebarEdge({ kind }: { kind: "sidebar-top" | "sidebar-bottom" }) {
  return (
    <div
      className={`absolute inset-x-0 z-10 h-2 cursor-ns-resize ${kind === "sidebar-top" ? "top-0" : "bottom-0"}`}
      onMouseDown={(event) => {
        if (event.button !== 0) return;
        window.overlay.dragStart(kind);
        window.addEventListener("mouseup", () => window.overlay.dragEnd(), { once: true });
      }}
    />
  );
}

export function Sidebar({ state }: { state: OverlayState }) {
  const [scrolledToEnd, setScrolledToEnd] = useState(false);
  const moreBelow = state.threads.length * SIDEBAR_SLOT_HEIGHT > state.sidebarListHeight && !scrolledToEnd;
  const left = state.side === "left" ? 0 : undefined;
  const right = state.side === "right" ? 0 : undefined;
  const threads = usePresence(state.threads, threadKey);
  const working = usePresence(state.working.length > 0 ? [state.working.length] : [], () => "working");
  const divider = usePresence(state.threads.length > 0 ? [true] : [], () => "divider");

  // The height once every slot has settled. Main sizes the window by it, and on Windows the window's shape
  // also clips drawing: a growing sidebar reports at once, a shrinking one after its last slide ends.
  const settledHeight = sidebarHeight(state.threads.length, state.working.length, state.sidebarListHeight);

  const departedAt = Math.max(working.departedAt, divider.departedAt, threads.departedAt);
  const reported = useRef<number | null>(null);
  const reportedListHeight = useRef(state.sidebarListHeight);
  useLayoutEffect(() => {
    const resizedDown = state.sidebarListHeight < reportedListHeight.current;
    reportedListHeight.current = state.sidebarListHeight;

    if (settledHeight === reported.current) return;

    const report = () => {
      reported.current = settledHeight;
      window.overlay.setExtent({ sidebarHeight: settledHeight });
    };

    // A shrinking list resizes the window at once; a departing thread waits for its slot's slide.
    if (reported.current === null || settledHeight > reported.current || resizedDown || reducedMotion()) {
      report();

      return;
    }

    const timer = setTimeout(report, Math.max(0, departedAt + SLIDE_MS - performance.now()));

    return () => clearTimeout(timer);
  }, [settledHeight, departedAt, state.sidebarListHeight]);

  const warnings = [
    state.t3 === "offline" ? "T3 Code is not running" : null,
    state.hotkeyFailed.length > 0 ? `Hotkey taken by another app: ${state.hotkeyFailed.join(", ")}` : null,
  ].filter((warning) => warning !== null);

  // A machine that does not answer has no row to explain itself, and it is not this PC's trouble:
  // the note says so in the tooltip, and the dot stays for what is wrong here.
  const machineNotes = state.machines.filter((machine) => !machine.reachable).map((machine) => `${machine.label} is unreachable`);

  const tooltip = useTooltip();

  const tipFor = (id: string): TooltipContent | undefined => {
    switch (id) {
      case "logo":
        return {
          title: "T3 overlay",
          detail: "Drag to move, right-click for settings",
          notes: [...warnings, ...machineNotes].map((text) => ({ text, color: "text-[var(--t3-warning-foreground)]" })),
        };
      case "new":
        return { title: "New thread" };
      case "working":
        return { title: `${state.working.length} working` };
    }

    const thread = state.threads.find((candidate) => threadKey(candidate) === id);

    return thread && threadTooltip(thread);
  };

  const tip = tooltip.shown && tipFor(tooltip.shown.id);
  const hover = useSidebarHover();
  const edge = state.latchedEdge;
  const width = state.collapsed ? NOTCH_WIDTH : SIDEBAR_WIDTH;
  const flare = edge === null ? 0 : FLARE_HEIGHT;

  // Floating, the sidebar is a rounded card. Latched, it is flush on the screen edge with no border there,
  // its shoulders flaring into the edge above and below.
  const body =
    edge === null
      ? "rounded-2xl border border-t3-border"
      : `${edge === "left" ? "border-r" : "border-l"} border-t3-border transition-[width] duration-150 ease-out motion-reduce:transition-none`;

  return (
    <>
      <div
        className={`absolute flex flex-col bg-t3-sidebar ${body}`}
        style={{
          top: state.sidebarOffsetY,
          left,
          right,
          width,
          height: state.collapsed ? NOTCH_HEIGHT : undefined,
          maxHeight: `calc(100% - ${state.sidebarOffsetY + flare}px)`,
        }}
        {...hover}
      >
        {edge !== null && (
          <>
            <Flare edge={edge} width={width} at="top" />
            <Flare edge={edge} width={width} at="bottom" />
          </>
        )}
        {state.collapsed ? (
          <Notch state={state} />
        ) : (
          <>
            {/* Out of the notch, the icons fade in as the body widens. */}
            <div
              className={`flex min-h-0 flex-col items-center overflow-y-auto px-2 py-2 [scrollbar-width:none] ${edge === null ? "" : "transition-opacity duration-150 starting:opacity-0"}`}
            >
              <button
                type="button"
                className={`${button} transition-colors ${state.t3 === "connected" ? "text-t3-fg" : "opacity-40"} ${state.locked ? "cursor-default" : "cursor-grab active:cursor-grabbing"}`}
                aria-label="T3 overlay"
                {...tooltip.anchor("logo")}
                onMouseDown={startMove}
                onContextMenu={() => window.overlay.setPopover(state.popover === "settings" ? null : "settings")}
              >
                <T3Wordmark className="h-3.5 w-auto" />
                {warnings.length > 0 && <span className="absolute top-0.5 right-0.5 size-2 rounded-full bg-[var(--t3-warning-foreground)] ring-2 ring-t3-sidebar" />}
              </button>

              <button
                type="button"
                className={`${button} ${pressable} my-1.5`}
                aria-label="New thread"
                {...tooltip.anchor("new")}
                disabled={state.t3 !== "connected"}
                onClick={() => window.overlay.open(NEW_THREAD)}
              >
                <Plus size={18} />
              </button>

              {working.slots.map(({ key, item: count, leaving }) => (
                <div key={key} className={`${slot} ${leaving ? closing : "h-[42px]"}`}>
                  <button
                    type="button"
                    className={`${button} ${pressable} text-[var(--t3-info-foreground)]! ${state.popover === "working" ? "bg-t3-accent ring-1 ring-t3-border/80 ring-inset" : ""}`}
                    aria-label={`${count} working`}
                    {...tooltip.anchor("working")}
                    onClick={() => window.overlay.setPopover(state.popover === "working" ? null : "working")}
                  >
                    <CircleDashed size={24} strokeWidth={1.5} />
                    {/* pb-0.5 lifts the 9px-tall digits 1px, so they sit 0.5px above the ring's center instead of 0.5px below. */}
                    <span className="absolute inset-0 flex items-center justify-center pb-0.5 text-xs font-bold tabular-nums">{count}</span>
                  </button>
                </div>
              ))}

              {divider.slots.map(({ key, leaving }) => (
                <div key={key} className={`${slot} ${leaving ? closing : "h-[5px]"}`}>
                  <div className="my-0.5 h-px w-6 shrink-0 bg-t3-border" />
                </div>
              ))}

              {/* The chosen height fits; the rest scroll. The side and bottom padding keep state badges from being clipped.
                  Each slot holds the gap above its icon, so the list starts at the divider and clips its top 2px,
                  where it started when the gap sat outside it. */}
              <div
                className="-mx-1 -mb-1 flex shrink-0 flex-col overflow-y-auto px-1 pb-1 [clip-path:inset(2px_0_0)] [scrollbar-width:none]"
                style={{
                  maxHeight: state.sidebarListHeight + 4,
                  maskImage: moreBelow ? "linear-gradient(to bottom, black calc(100% - 18px), transparent)" : undefined,
                }}
                onScroll={(event) => {
                  const list = event.currentTarget;
                  setScrolledToEnd(list.scrollTop + list.clientHeight >= list.scrollHeight - 2);
                }}
              >
                {threads.slots.map(({ key, item: thread, order, leaving }) => (
                  <div key={key} className={`${slot} justify-end ${leaving ? closing : "h-[42px]"}`} style={{ order }}>
                    <button
                      type="button"
                      className={`${button} ${pressable} ${sameThread(state.panel, thread) ? "bg-t3-accent ring-1 ring-t3-border/80 ring-inset" : ""}`}
                      aria-label={thread.title}
                      {...tooltip.anchor(key)}
                      onClick={() => window.overlay.open(sameThread(state.panel, thread) ? null : thread)}
                      onContextMenu={() => window.overlay.threadMenu(thread)}
                    >
                      <ProjectGlyph icon={thread.icon} size={26} />
                      <StateBadge key={thread.state} state={thread.state} unread={state.unread.some((ref) => sameThread(ref, thread))} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
            {/* With no threads there is no list to resize, and a stray drag would save it at one row. */}
            {!state.locked && state.threads.length > 0 && (
              <>
                <SidebarEdge kind="sidebar-top" />
                <SidebarEdge kind="sidebar-bottom" />
              </>
            )}
          </>
        )}
      </div>
      {tooltip.shown && tip && <Tooltip side={state.side} shown={tooltip.shown} content={tip} />}
    </>
  );
}
