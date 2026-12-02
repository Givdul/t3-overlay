import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import {
  DEFAULT_SETTINGS,
  SIDEBAR_SLOT_HEIGHT,
  TEXT_OUTLINES,
  type OverlaySettings,
  type Side,
  type TextOutline,
  type ThreadRef,
} from "../shared/types";

export interface Persisted {
  /** Sidebar top-left in screen DIPs, tied to the display it was placed on. */
  anchor: { displayId: number; x: number; y: number } | null;
  /**
   * The edge the sidebar is **Latched** to, null while **Floating**. Undefined in a state.json saved before
   * latching existed: main settles it against the displays once they can be read.
   */
  latchedEdge: Side | null | undefined;
  panelSize: { width: number; height: number };
  /** Height in pixels of the thread list. */
  sidebarListHeight: number;
  opacity: number;
  locked: boolean;
  settings: OverlaySettings;
  lastThread: ThreadRef | null;
}

export interface Config {
  hotkeys: { focus: string; toggle: string };
}

const DEFAULT_PERSISTED: Persisted = {
  anchor: null,
  // A fresh install starts on the middle of the primary display's right edge.
  latchedEdge: "right",
  panelSize: { width: 440, height: 560 },
  // Five rows, as the thread list was before it took a pixel height.
  sidebarListHeight: 5 * SIDEBAR_SLOT_HEIGHT,
  opacity: 0.85,
  locked: false,
  settings: DEFAULT_SETTINGS,
  lastThread: null,
};

const DEFAULT_CONFIG: Config = {
  hotkeys: { focus: "Control+Shift+Space", toggle: "Control+Shift+H" },
};

export const statePath = () => join(app.getPath("userData"), "state.json");
export const configPath = () => join(app.getPath("userData"), "config.json");

function readJson<T extends object>(path: string, fallback: T): T {
  try {
    return { ...fallback, ...JSON.parse(readFileSync(path, "utf8")) };
  } catch {
    return { ...fallback };
  }
}

export function loadPersisted(): Persisted {
  const saved = existsSync(statePath());
  const stored = readJson<Partial<Persisted>>(statePath(), {});
  const persisted: Persisted = { ...DEFAULT_PERSISTED, ...stored };
  const settings = { ...DEFAULT_SETTINGS, ...persisted.settings };
  // The default only fits a fresh install; a saved position keeps its place until main checks it against its display.
  const latchedEdge = saved && !("latchedEdge" in stored) ? undefined : persisted.latchedEdge;

  return { ...persisted, latchedEdge, settings: { ...settings, textOutline: parseTextOutline(settings.textOutline) } };
}

/** Before "Thick" existed, the outline was a boolean: true was today's "thin". */
type StoredTextOutline = TextOutline | boolean;

function parseTextOutline(value: StoredTextOutline): TextOutline {
  if (value === true) return "thin";

  return TEXT_OUTLINES.find((outline) => outline === value) ?? DEFAULT_SETTINGS.textOutline;
}

export function savePersisted(value: Persisted) {
  writeFileSync(statePath(), JSON.stringify(value, null, 2));
}

export function loadConfig(): Config {
  if (!existsSync(configPath())) writeFileSync(configPath(), JSON.stringify(DEFAULT_CONFIG, null, 2));
  const config = readJson(configPath(), DEFAULT_CONFIG);

  return { hotkeys: { ...DEFAULT_CONFIG.hotkeys, ...config.hotkeys } };
}
