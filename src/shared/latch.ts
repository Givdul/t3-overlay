import { SIDEBAR_WIDTH, type Side } from "./types";

/**
 * Pure geometry for the **Latched** sidebar: where it sits, how a drag snaps it onto a display's edge,
 * pulls it off, or carries it across a seam, and the outline it draws there. No Electron here, so main and
 * the renderer share it and it runs under plain Node.
 */

/** Height of each concave fillet above and below a **Latched** body: its radius where it meets the screen edge. */
export const FLARE_HEIGHT = 14;

/** Radius of a **Latched** body's two rounded inner corners. */
export const CORNER_IN = 12;

/** Bezier handle length for a quarter circle of radius 1. */
const KAPPA = 0.5523;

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

/** Where the sidebar box sits and how big it is: the body, plus its fillets when latched. */
export interface Silhouette {
  /** Screen x of the box's left edge. */
  x: number;
  /** Screen y of the body's top; a latched box's fillets reach `FLARE_HEIGHT` above and below it. */
  bodyTop: number;
  bodyHeight: number;
  width: number;
  flare: number;
}

export function silhouette(anchor: Point, edge: Side | null, sidebarHeight: number, area: Rect): Silhouette {
  if (edge === null) return { x: anchor.x, bodyTop: anchor.y, bodyHeight: sidebarHeight, width: SIDEBAR_WIDTH, flare: 0 };

  const bodyTop = clampLatchedTop(anchor.y, sidebarHeight, area);

  return { x: latchedX(area, edge), bodyTop, bodyHeight: sidebarHeight, width: SIDEBAR_WIDTH, flare: FLARE_HEIGHT };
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

/**
 * The whole **Latched** outline, fillets and body in one path, for a right-edge latch with the screen edge at
 * x = `width` and the body from y = `FLARE_HEIGHT` down `bodyHeight`. Each fillet leaves the screen edge
 * vertically and turns a quarter circle into a horizontal bridge; the body's inner corners are rounded.
 * Left edges mirror it. `fill` closes along the screen edge. `stroke` stays open there and sits half a pixel
 * inside the fill, so its 1px line lands on whole pixels.
 */
export function latchedPaths(width: number, bodyHeight: number) {
  const ro = FLARE_HEIGHT;
  const ri = CORNER_IN;
  const total = bodyHeight + 2 * ro;

  const outline = (inset: number) => {
    const top = ro + inset;
    const bottom = ro + bodyHeight - inset;

    return [
      `M ${width} 0`,
      `C ${width} ${ro * KAPPA} ${width - ro * (1 - KAPPA)} ${top} ${width - ro} ${top}`,
      `L ${inset + ri} ${top}`,
      `C ${inset + ri * (1 - KAPPA)} ${top} ${inset} ${top + ri * (1 - KAPPA)} ${inset} ${top + ri}`,
      `L ${inset} ${bottom - ri}`,
      `C ${inset} ${bottom - ri * (1 - KAPPA)} ${inset + ri * (1 - KAPPA)} ${bottom} ${inset + ri} ${bottom}`,
      `L ${width - ro} ${bottom}`,
      `C ${width - ro * (1 - KAPPA)} ${bottom} ${width} ${total - ro * KAPPA} ${width} ${total}`,
    ].join(" ");
  };

  return { fill: `${outline(0)} Z`, stroke: outline(0.5) };
}
