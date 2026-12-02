import { SIDEBAR_WIDTH, type OverlayState, type Side, type SidebarThread } from "./types";

/**
 * Pure geometry for the **Latched** sidebar: where it sits, how a drag snaps it onto a display's edge,
 * pulls it off, or carries it across a seam, and what the **Auto-collapse** notch shows. No Electron here,
 * so main and the renderer share it and it runs under plain Node.
 */

/** Height of each concave shoulder above and below a **Latched** body. */
export const FLARE_HEIGHT = 20;

/** The **Auto-collapse** notch's width and its body's height, flares not included. */
export const NOTCH_WIDTH = 12;
export const NOTCH_HEIGHT = 84;

/** A **Floating** sidebar this close to a display's left or right edge latches onto it. */
export const SNAP_DISTANCE = 24;

/** A **Latched** sidebar pulled away from, or pushed through, its edge this far lets go. */
export const BREAKAWAY_DISTANCE = 36;

/** Rounding slack when deciding whether a saved position already sits on an edge. */
const FLUSH_TOLERANCE = 2;

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface DisplayArea {
  id: number;
  workArea: Rect;
}

export interface Anchor {
  displayId: number;
  x: number;
  y: number;
}

/** The sidebar's left edge when latched to `edge` of `area`, at full width. */
export function latchedX(area: Rect, edge: Side): number {
  return edge === "left" ? area.x : area.x + area.width - SIDEBAR_WIDTH;
}

/** A body top that keeps the whole silhouette, flares included, inside the work area. */
export function clampLatchedTop(top: number, bodyHeight: number, area: Rect): number {
  const min = area.y + FLARE_HEIGHT;
  const max = area.y + area.height - FLARE_HEIGHT - bodyHeight;

  return Math.round(Math.max(min, Math.min(top, max)));
}

/** A **Floating** body inside the work area. */
function clampFloating(point: Point, bodyHeight: number, area: Rect): Point {
  return {
    x: Math.max(area.x, Math.min(point.x, area.x + area.width - SIDEBAR_WIDTH)),
    y: Math.max(area.y, Math.min(point.y, area.y + area.height - bodyHeight)),
  };
}

/** The notch's body top: centered on the expanded sidebar's midpoint, kept inside the work area. */
export function notchTop(sidebarTop: number, sidebarHeight: number, area: Rect): number {
  return clampLatchedTop(sidebarTop + sidebarHeight / 2 - NOTCH_HEIGHT / 2, NOTCH_HEIGHT, area);
}

/** Where the sidebar box sits and how big it is: the notch when collapsed, the body plus its flares when latched. */
export interface Silhouette {
  /** Screen x of the box's left edge. */
  x: number;
  /** Screen y of the body's top; a latched box's flares reach `FLARE_HEIGHT` above and below it. */
  bodyTop: number;
  bodyHeight: number;
  width: number;
  flare: number;
}

export function silhouette(anchor: Point, edge: Side | null, collapsed: boolean, sidebarHeight: number, area: Rect): Silhouette {
  if (edge === null) return { x: anchor.x, bodyTop: anchor.y, bodyHeight: sidebarHeight, width: SIDEBAR_WIDTH, flare: 0 };

  const width = collapsed ? NOTCH_WIDTH : SIDEBAR_WIDTH;
  const x = edge === "left" ? area.x : area.x + area.width - width;

  if (collapsed) return { x, bodyTop: notchTop(anchor.y, sidebarHeight, area), bodyHeight: NOTCH_HEIGHT, width, flare: FLARE_HEIGHT };

  return { x, bodyTop: clampLatchedTop(anchor.y, sidebarHeight, area), bodyHeight: sidebarHeight, width, flare: FLARE_HEIGHT };
}

/** Whether the latched sidebar rests as the notch. Any open surface, tooltip, hover or drag keeps it expanded. */
export function shouldCollapse(input: {
  latchedEdge: Side | null;
  autoCollapse: boolean;
  hovered: boolean;
  panelOpen: boolean;
  popoverOpen: boolean;
  tooltipShown: boolean;
  dragging: boolean;
}): boolean {
  return (
    input.latchedEdge !== null &&
    input.autoCollapse &&
    !input.hovered &&
    !input.panelOpen &&
    !input.popoverOpen &&
    !input.tooltipShown &&
    !input.dragging
  );
}

/**
 * A position saved before latching existed: it latches only if it already sits flush on its display's left
 * or right work-area edge, else it floats where it was. No saved anchor meant the old default spot,
 * the middle of the primary display's left edge, which is flush.
 */
export function migratedLatchedEdge(anchor: Anchor | null, displays: DisplayArea[]): Side | null {
  if (anchor === null) return "left";

  const display = displays.find((candidate) => candidate.id === anchor.displayId);

  if (display === undefined) return null;

  if (Math.abs(anchor.x - latchedX(display.workArea, "left")) <= FLUSH_TOLERANCE) return "left";

  if (Math.abs(anchor.x - latchedX(display.workArea, "right")) <= FLUSH_TOLERANCE) return "right";

  return null;
}

/** The display whose work area is closest to `point`; zero for any display that contains it. */
export function nearestDisplay(point: Point, displays: DisplayArea[]): DisplayArea {
  const distance = ({ workArea: area }: DisplayArea) => {
    const dx = Math.max(area.x - point.x, 0, point.x - (area.x + area.width));
    const dy = Math.max(area.y - point.y, 0, point.y - (area.y + area.height));

    return dx * dx + dy * dy;
  };

  const [first, ...rest] = displays;

  if (first === undefined) throw new Error("nearestDisplay: no displays");

  return rest.reduce((best, display) => (distance(display) < distance(best) ? display : best), first);
}

export interface DragPosition {
  anchor: Anchor;
  latchedEdge: Side | null;
}

/**
 * One tick of a move drag. `free` is where the cursor's grab offset would put the sidebar's top-left with
 * no magnets. A **Latched** sidebar slides along its edge until the cursor pulls it `BREAKAWAY_DISTANCE`
 * off the edge, or pushes it that far through a seam onto the next display; a **Floating** one latches
 * once within `SNAP_DISTANCE` of a display's left or right edge.
 */
export function dragStep(previous: DragPosition, free: Point, sidebarHeight: number, displays: DisplayArea[]): DragPosition {
  const edge = previous.latchedEdge;
  const current = displays.find((display) => display.id === previous.anchor.displayId);

  if (edge !== null && current !== undefined) {
    const area = current.workArea;
    const x = latchedX(area, edge);
    // Positive when the cursor pulls inward, away from the screen edge; negative when it pushes outward.
    const inward = edge === "left" ? free.x - x : x - free.x;
    const crossed = -inward > BREAKAWAY_DISTANCE && nearestDisplay(center(free, sidebarHeight), displays).id !== current.id;

    if (inward <= BREAKAWAY_DISTANCE && !crossed) {
      return { anchor: { displayId: current.id, x, y: clampLatchedTop(free.y, sidebarHeight, area) }, latchedEdge: edge };
    }
  }

  const display = nearestDisplay(center(free, sidebarHeight), displays);
  const area = display.workArea;
  const point = clampFloating(free, sidebarHeight, area);

  for (const side of ["left", "right"] as const) {
    if (Math.abs(point.x - latchedX(area, side)) <= SNAP_DISTANCE) {
      return { anchor: { displayId: display.id, x: latchedX(area, side), y: clampLatchedTop(point.y, sidebarHeight, area) }, latchedEdge: side };
    }
  }

  return { anchor: { displayId: display.id, x: Math.round(point.x), y: Math.round(point.y) }, latchedEdge: null };
}

function center(topLeft: Point, height: number): Point {
  return { x: topLeft.x + SIDEBAR_WIDTH / 2, y: topLeft.y + height / 2 };
}

/** The collapsed notch's grip, by strict priority: failed, then waiting on the user, working, unread, idle. */
export type GripTone = "failed" | "attention" | "working" | "unread" | "idle" | "offline";

export function gripTone(state: Pick<OverlayState, "threads" | "working" | "unread" | "t3">): GripTone {
  const threads: SidebarThread[] = [...state.threads, ...state.working];

  if (threads.some((thread) => thread.state === "failed")) return "failed";

  if (threads.some((thread) => thread.state === "approval" || thread.state === "input")) return "attention";

  if (threads.some((thread) => thread.state === "working")) return "working";

  if (state.unread.length > 0) return "unread";

  return state.t3 === "connected" ? "idle" : "offline";
}

/**
 * One concave shoulder, drawn for a right-edge latch with the screen edge at x = `width` and the body
 * below y = `FLARE_HEIGHT`. It leaves the screen edge vertically and meets the body's inner side vertically,
 * so it tapers into the edge like a side-mounted Dynamic Island. Left edges and bottom shoulders flip it.
 */
export function flarePaths(width: number) {
  const half = FLARE_HEIGHT / 2;

  return {
    fill: `M ${width} 0 C ${width} ${half} 0 ${half} 0 ${FLARE_HEIGHT} L ${width} ${FLARE_HEIGHT} Z`,
    // Half a pixel in, so the 1px stroke lines up with the body's 1px inner border.
    stroke: `M ${width} 0 C ${width} ${half} 0.5 ${half} 0.5 ${FLARE_HEIGHT}`,
  };
}
