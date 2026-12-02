import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { TEXT_OUTLINES, type OverlayState, type TextOutline } from "../../shared/types";
import { ProjectGlyph } from "./ThreadIcon";

/** A popover's card. It reports its height, so the window's shape ends where the card does. */
function Surface({ side, className, style, children }: { side: OverlayState["side"]; className: string; style: CSSProperties; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    // The layout height: a bounding rect would include the entrance's scale, and the shape would clip the card.
    const observer = new ResizeObserver(([entry]) => {
      const height = entry?.borderBoxSize[0]?.blockSize;

      if (height !== undefined) window.overlay.setExtent({ popoverHeight: Math.ceil(height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={`overflow-hidden rounded-lg t3-dropdown-glass shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)] transition-[opacity,scale] duration-200 ease-out starting:opacity-0 motion-safe:starting:scale-98 ${side === "left" ? "origin-top-left" : "origin-top-right"} ${className}`}
      style={style}
    >
      {children}
    </div>
  );
}

export function WorkingPopover({ state, style }: { state: OverlayState; style: CSSProperties }) {
  return (
    <Surface side={state.side} className="flex flex-col" style={style}>
      <div className="flex items-center justify-between px-3 pt-2.5 pb-1 text-xs font-medium text-t3-muted">
        Working
        <span className="tabular-nums">{state.working.length}</span>
      </div>
      <div className="flex min-h-0 flex-col overflow-y-auto p-1">
        {state.working.map((thread) => (
          <button
            key={`${thread.environmentId}:${thread.threadId}`}
            type="button"
            className="flex items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-xs text-t3-fg/90 transition-colors hover:bg-t3-accent hover:text-t3-fg"
            onClick={() => window.overlay.open(thread)}
          >
            <span className="flex size-5 shrink-0 items-center justify-center">
              <ProjectGlyph icon={thread.icon} size={16} />
            </span>
            <span className="min-w-0">
              <span className="block truncate">{thread.title}</span>
              <span className="block truncate text-[11px] text-t3-muted">
                {[thread.projectName, thread.environmentLabel].filter(Boolean).join(" · ")}
              </span>
            </span>
          </button>
        ))}
      </div>
    </Surface>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-[13px]">
      {label}
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className="group inline-flex h-[18px] w-8 shrink-0 items-center rounded-full bg-white/15 p-0.5 transition-colors aria-checked:bg-sky-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
        onClick={() => onChange(!checked)}
      >
        <span className="size-3.5 rounded-full bg-white shadow-sm transition-transform group-aria-checked:translate-x-3.5" />
      </button>
    </label>
  );
}

const OUTLINE_LABELS: Record<TextOutline, string> = { off: "Off", thin: "Thin", thick: "Thick" };

function OutlinePicker({ value, onChange }: { value: TextOutline; onChange: (value: TextOutline) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 text-[13px]">
      <span id="text-outline-label">Text outline</span>
      <div role="radiogroup" aria-labelledby="text-outline-label" className="flex shrink-0 rounded-full bg-white/15 p-0.5">
        {TEXT_OUTLINES.map((outline) => (
          <button
            key={outline}
            type="button"
            role="radio"
            aria-checked={value === outline}
            className="cursor-pointer rounded-full px-2 text-[11px] leading-[14px] text-t3-muted transition-colors hover:text-t3-fg aria-checked:bg-sky-400 aria-checked:text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            onClick={() => onChange(outline)}
          >
            {OUTLINE_LABELS[outline]}
          </button>
        ))}
      </div>
    </div>
  );
}

export function SettingsPopover({ state, style }: { state: OverlayState; style: CSSProperties }) {
  const { settings } = state;
  return (
    <Surface side={state.side} className="flex flex-col gap-3 p-3" style={style}>
      <Toggle label="Lock position" checked={state.locked} onChange={(locked) => window.overlay.setLocked(locked)} />
      <Toggle
        label="Auto-collapse when latched"
        checked={settings.autoCollapseLatched}
        onChange={(autoCollapseLatched) => window.overlay.setSettings({ autoCollapseLatched })}
      />
      <Toggle
        label="Title in composer"
        checked={settings.titleInComposer}
        onChange={(titleInComposer) => window.overlay.setSettings({ titleInComposer })}
      />
      <OutlinePicker value={settings.textOutline} onChange={(textOutline) => window.overlay.setSettings({ textOutline })} />
      <Toggle
        label="Compact composer"
        checked={settings.compactComposer}
        onChange={(compactComposer) => window.overlay.setSettings({ compactComposer })}
      />
      <Toggle
        label="Close after sending"
        checked={settings.closeOnSend}
        onChange={(closeOnSend) => window.overlay.setSettings({ closeOnSend })}
      />
      <Toggle
        label="Open threads when done"
        checked={settings.openWhenDone}
        onChange={(openWhenDone) => window.overlay.setSettings({ openWhenDone })}
      />
      <PercentSlider label="Chat background" value={state.opacity} onChange={(opacity) => window.overlay.setOpacity(opacity)} />
      <PercentSlider
        label="Message bubbles"
        value={settings.bubbles}
        zeroLabel="Off"
        onChange={(bubbles) => window.overlay.setSettings({ bubbles })}
      />
    </Surface>
  );
}

function PercentSlider({
  label,
  value,
  zeroLabel,
  onChange,
}: {
  label: string;
  value: number;
  /** Shown instead of "0%". */
  zeroLabel?: string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1.5 text-[13px]">
      <span className="flex justify-between">
        {label}
        <span className="text-t3-muted tabular-nums">{value === 0 && zeroLabel ? zeroLabel : `${Math.round(value * 100)}%`}</span>
      </span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        className="accent-sky-400"
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </label>
  );
}
