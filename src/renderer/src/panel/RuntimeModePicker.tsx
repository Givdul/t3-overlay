import { ChevronDown, Lock, LoaderCircle, PenLine, ShieldCheck, ShieldOff } from "lucide-react";
import { useState } from "react";
import type { PanelManagedPolicy } from "../../../shared/panel";
import { usePopoverDismiss } from "./usePopoverDismiss";

// The composer's permission control: the thread's runtime mode with T3's own labels, and the modes its
// provider supports (apps/web/src/components/ComposerContextPermissions.tsx,
// apps/web/src/components/chat/runtimeModeConfig.ts). A pick dispatches `thread.runtime-mode.set`.

/** T3's labels, descriptions and icons for its runtime modes (providerPolicy.ts, RuntimeMode). */
export const RUNTIME_MODES = [
  { mode: "approval-required", label: "Supervised", description: "Ask before commands and file changes.", icon: Lock },
  { mode: "auto-accept-edits", label: "Auto-accept edits", description: "Auto-approve edits, ask before other actions.", icon: PenLine },
  { mode: "auto", label: "Auto", description: "Supported providers approve routine actions; others still ask.", icon: ShieldCheck },
  { mode: "full-access", label: "Full access", description: "Allow commands and edits without prompts.", icon: ShieldOff },
] as const;

/** A mode's rank in T3's order, narrowest first; a policy's ceiling caps what a thread may run. */
function rank(mode: string): number {
  return RUNTIME_MODES.findIndex((option) => option.mode === mode);
}

/** T3's message for a mode an administrator's policy does not allow (managedPolicy.ts, managedRuntimeModeDenial). */
function policyDenial(policy: PanelManagedPolicy | null, mode: string): string | undefined {
  if (policy === null || policy.maxRuntimeMode === null) return undefined;

  if (rank(mode) <= rank(policy.maxRuntimeMode)) return undefined;

  const allowed = RUNTIME_MODES.find((option) => option.mode === policy.maxRuntimeMode);

  return `${policy.organization} limits threads to ${allowed?.label ?? policy.maxRuntimeMode}.`;
}

/** The modes a provider supports (all when it names none) and the one a thread really runs. */
export function compatibleRuntimeModes(runtimeMode: string, supported: string[]) {
  const all: string[] = RUNTIME_MODES.map((option) => option.mode);
  const modes = supported.length > 0 ? all.filter((mode) => supported.includes(mode)) : all;

  return { modes, mode: modes.includes(runtimeMode) ? runtimeMode : (modes[0] ?? runtimeMode) };
}

interface RuntimeModePickerProps {
  /** The thread's permission mode, from its projection. */
  current: string;
  /** The modes the selected model's provider supports. */
  supported: string[];
  /** The administrator's cap on modes, when one applies. */
  policy: PanelManagedPolicy | null;
  /** The draft composer keeps its pick for the thread it creates; an open thread writes through main. */
  onPick?: (mode: string) => void;
}

export function RuntimeModePicker({ current, supported, policy, onPick }: RuntimeModePickerProps) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The mode under the pointer or focus, whose name and description the menu previews. */
  const [preview, setPreview] = useState<string | null>(null);
  const anchor = usePopoverDismiss(open, () => setOpen(false));

  const { modes, mode } = compatibleRuntimeModes(current, supported);
  const choices = RUNTIME_MODES.filter((option) => modes.includes(option.mode));
  const shown = RUNTIME_MODES.find((option) => option.mode === mode) ?? RUNTIME_MODES[0];
  const Icon = shown.icon;
  const previewed = choices.find((option) => option.mode === preview) ?? shown;
  // A thread already above a policy's ceiling is refused; the menu offers the broadest mode left.
  const ceiling = policy === null ? undefined : policyDenial(policy, mode);
  const fallback = ceiling === undefined ? undefined : [...modes].reverse().find((candidate) => policyDenial(policy, candidate) === undefined);
  const fallbackLabel = RUNTIME_MODES.find((option) => option.mode === fallback)?.label ?? fallback;

  async function pick(next: string) {
    if (saving !== null || next === mode) {
      setOpen(false);

      return;
    }

    if (onPick !== undefined) {
      onPick(next);
      setOpen(false);

      return;
    }

    setSaving(next);
    setError(null);

    const reply = await window.overlay.panel({ type: "setRuntimeMode", runtimeMode: next });

    setSaving(null);

    if (!reply.ok) {
      setError(reply.error);

      return;
    }

    setOpen(false);
  }

  return (
    <div ref={anchor} className="relative flex min-w-0 shrink-0">
      <button
        type="button"
        title={`Permissions: ${shown.label}`}
        aria-label={`Permissions: ${shown.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        data-open={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          setError(null);
          setPreview(null);
          setOpen((value) => !value);
        }}
        className="flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-xs font-normal whitespace-nowrap text-t3-muted hover:bg-t3-fg/[0.09] hover:text-t3-fg data-[open=true]:bg-t3-fg/[0.09] data-[open=true]:text-t3-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70"
      >
        <Icon className="size-3.5 shrink-0" />
        <span className="min-w-0 truncate">{shown.label}</span>
        <ChevronDown className="size-3 shrink-0" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Permissions"
          className="t3-dropdown-glass absolute right-0 bottom-full z-30 mb-1.5 grid w-72 max-w-[calc(100vw-2rem)] gap-1.5 rounded-lg px-2 py-1.5 shadow-[var(--t3-shadow-dropdown)]"
        >
          <p className="text-xs font-medium text-t3-muted">Permissions</p>
          <div
            role="group"
            aria-label="Permissions"
            className="flex rounded-lg bg-[color-mix(in_srgb,var(--t3-input)_40%,transparent)] p-0.5"
            // The row reads horizontally, so Left and Right move between enabled modes.
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitemradio"]:not(:disabled)'));
              const next = items[items.findIndex((item) => item === document.activeElement) + (event.key === "ArrowRight" ? 1 : -1)];

              if (next === undefined) return;
              event.preventDefault();
              next.focus();
            }}
          >
            {choices.map((option) => {
              const OptionIcon = option.icon;
              const denial = policyDenial(policy, option.mode);

              return (
                <button
                  key={option.mode}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.mode === mode}
                  aria-label={option.label}
                  title={denial ?? option.description}
                  data-checked={option.mode === mode}
                  disabled={denial !== undefined || saving !== null}
                  onMouseDown={(event) => event.preventDefault()}
                  onPointerEnter={() => setPreview(option.mode)}
                  onPointerLeave={() => setPreview(null)}
                  onFocus={() => setPreview(option.mode)}
                  onBlur={() => setPreview(null)}
                  onClick={() => void pick(option.mode)}
                  className="flex h-6 flex-1 items-center justify-center text-t3-muted outline-none first:rounded-l-md last:rounded-r-md hover:text-t3-fg focus-visible:ring-2 focus-visible:ring-[var(--t3-primary)]/70 focus-visible:ring-inset disabled:opacity-40 data-[checked=false]:hover:bg-t3-accent data-[checked=true]:bg-[color-mix(in_srgb,var(--t3-input)_72%,transparent)] data-[checked=true]:text-t3-fg"
                >
                  {saving === option.mode ? <LoaderCircle size={14} className="animate-spin" /> : <OptionIcon size={14} />}
                </button>
              );
            })}
          </div>
          <div className="grid gap-0.5">
            <span className={`text-sm ${previewed.mode === mode ? "text-t3-fg" : "text-t3-muted"}`}>{previewed.label}</span>
            {/* Two lines reserved, so the menu does not shift while modes are previewed. */}
            <span className="min-h-8 text-xs leading-4 text-t3-muted">{policyDenial(policy, previewed.mode) ?? previewed.description}</span>
          </div>

          {/* T3 offers the broadest mode left when a thread already runs above the policy's ceiling. */}
          {ceiling !== undefined && fallback !== undefined && (
            <div className="border-t border-[var(--t3-border)] pt-1.5">
              <p className="text-xs leading-4 text-t3-muted">{ceiling}</p>
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void pick(fallback)}
                className="mt-1 rounded-md px-1.5 py-1 text-xs font-medium text-t3-fg transition-colors hover:bg-t3-accent"
              >
                Switch to {fallbackLabel}
              </button>
            </div>
          )}
          {error !== null && <p className="text-xs whitespace-pre-wrap text-[var(--t3-error-foreground)]">{error}</p>}
        </div>
      )}
    </div>
  );
}
