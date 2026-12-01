import { Check, ChevronUp, Monitor } from "lucide-react";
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
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
        className="flex h-6 min-w-0 items-center gap-1 rounded-full px-1.5 text-[11px] transition-colors hover:bg-t3-accent"
      >
        <Monitor size={13} className="shrink-0 text-t3-muted" />
        <span className="min-w-0 truncate text-t3-fg">{label}</span>
        <ChevronUp size={11} className="shrink-0 text-t3-muted" />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Machine"
          className="absolute bottom-full left-0 z-20 mb-1 w-[230px] overflow-hidden rounded-xl border border-[var(--t3-border)] bg-[var(--t3-popover)] shadow-xl shadow-black/40"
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
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] text-t3-fg transition-colors hover:bg-t3-accent"
                >
                  <Monitor size={16} className="shrink-0 text-t3-muted" />
                  <span className="min-w-0 flex-1 truncate">{machine.label}</span>
                  {isSelected && <Check size={13} className="shrink-0 text-t3-fg" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
