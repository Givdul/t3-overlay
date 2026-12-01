import { Check, Monitor } from "lucide-react";
import { useState } from "react";
import { usePopoverDismiss } from "./usePopoverDismiss";

// The draft composer's machine control, beside its project picker: this PC, or a linked machine that
// answers, where `/mcp` starts the thread. Drawn only when there is more than one to choose from.

export interface MachineChoice {
  /** Null for this PC. */
  environmentId: string | null;
  label: string;
}

interface MachinePickerProps {
  machines: MachineChoice[];
  current: string | null;
  onSelect(environmentId: string | null): void;
}

export function MachinePicker({ machines, current, onSelect }: MachinePickerProps) {
  const [open, setOpen] = useState(false);
  const anchor = usePopoverDismiss(open, () => setOpen(false));
  const selected = machines.find((machine) => machine.environmentId === current) ?? machines[0];
  const label = selected?.label ?? "This PC";

  return (
    <div ref={anchor} className="relative flex min-w-0 shrink-[2]">
      <button
        type="button"
        title={`New thread on ${label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-open={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
        className="flex h-6 min-w-0 items-center gap-1 rounded-[var(--t3-control-radius)] px-1.5 text-xs whitespace-nowrap text-t3-muted hover:bg-t3-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70 hover:text-t3-fg data-[open=true]:bg-t3-accent data-[open=true]:text-t3-fg"
      >
        <Monitor size={12} className="shrink-0" />
        <span className="min-w-0 truncate">{label}</span>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Machine"
          className="t3-dropdown-glass absolute bottom-full left-0 z-30 mb-1.5 w-[230px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg shadow-[var(--t3-shadow-dropdown)]"
        >
          <div className="panel-scroll max-h-[min(16rem,55vh)] overflow-y-auto p-1">
            {machines.map((machine) => {
              const isSelected = machine.environmentId === (selected?.environmentId ?? null);

              return (
                <button
                  key={machine.environmentId ?? "this-pc"}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (!isSelected) onSelect(machine.environmentId);
                    setOpen(false);
                  }}
                  className="flex min-h-8 w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-sm text-t3-fg hover:bg-[color-mix(in_srgb,var(--t3-foreground)_9%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70"
                >
                  <Monitor size={16} className="shrink-0 text-t3-muted" />
                  <span className="min-w-0 flex-1 truncate">{machine.label}</span>
                  {isSelected && <Check size={14} className="shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
