import { Check, LoaderCircle, Workflow, Zap } from "lucide-react";
import { useState } from "react";
import type { PanelModel, PanelModelOption, PanelModelOptionDescriptor, PanelModelSelection, PanelModelSelectOption } from "../../../shared/panel";
import { resolvedTraits, selectableChoices, withChange } from "./modelTraits";

// The model picker's effort side: the options the selected model declares — reasoning effort, fast mode,
// context window, whatever else its agent lists — with the value the thread would run
// (apps/web/src/components/chat/ComposerModelEffort.tsx). A pick writes the model's whole option set
// through `thread.model-selection.set`, as T3's own composer does.

const FAST_MODE = "fastMode";
const ULTRACODE = "ultracode";
const CONTEXT_WINDOW = "contextWindow";

export interface ModelOptions {
  descriptors: PanelModelOptionDescriptor[];
  /** The option value on its way to T3, as `id:value`. */
  saving: string | null;
  error: string | null;
  write(id: string, value: string | boolean): void;
}

/** The selected model's options and their writer; a draft keeps its pick for the thread it creates. */
export function useModelOptions(
  model: PanelModel | null,
  current: PanelModelSelection,
  onPick: ((options: PanelModelOption[]) => void) | undefined,
): ModelOptions {
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const descriptors = model === null ? [] : resolvedTraits(model, current);

  async function write(id: string, value: string | boolean) {
    if (saving !== null) return;

    const next = withChange(descriptors, id, value);

    if (onPick !== undefined) {
      onPick(next);

      return;
    }

    const key = `${id}:${String(value)}`;
    setSaving(key);
    setError(null);

    const reply = await window.overlay.panel({ type: "setModel", instanceId: current.instanceId, model: current.model, options: next });

    setSaving(null);

    if (!reply.ok) setError(reply.error);
  }

  return { descriptors, saving, error, write: (id, value) => void write(id, value) };
}

/** The trigger's effort word, fast bolt, ultracode mark and context window, after the model's name. */
export function EffortSuffix({ descriptors }: { descriptors: PanelModelOptionDescriptor[] }) {
  const effort = descriptors.find((descriptor) => descriptor.type === "select" && descriptor.id !== CONTEXT_WINDOW);
  const word = effort?.type === "select" ? effort.options.find((option) => option.id === effort.currentValue)?.label : undefined;
  const fast = descriptors.some((descriptor) => descriptor.id === FAST_MODE && descriptor.currentValue === true);
  const ultracode = descriptors.some((descriptor) => descriptor.id === ULTRACODE && descriptor.currentValue === true);
  const contextWindow = descriptors.find((descriptor) => descriptor.id === CONTEXT_WINDOW);

  const windowLabel =
    contextWindow?.type === "select" ? contextWindow.options.find((option) => option.id === contextWindow.currentValue)?.label : undefined;

  if (word === undefined && !fast && !ultracode && windowLabel === undefined) return null;

  return (
    <span className="-ms-0.5 flex shrink-0 items-center gap-1.5 text-t3-muted group-hover/model-trigger:text-t3-fg group-data-[open=true]/model-trigger:text-t3-fg">
      {word !== undefined && <span className="max-w-24 truncate">{word}</span>}
      {fast && <Zap size={12} className="fill-current" />}
      {ultracode && <Workflow size={12} />}
      {windowLabel !== undefined && <span className="max-w-24 truncate text-xs">{windowLabel}</span>}
    </span>
  );
}

/** The docked column: each list the model declares (reasoning effort first), one radio row per value. */
export function EffortColumn({ options, modelLabel }: { options: ModelOptions; modelLabel: string }) {
  const selects = options.descriptors.filter((descriptor): descriptor is PanelModelSelectOption => descriptor.type === "select");

  return (
    <>
      <div className="shrink-0 px-3 pt-2.5">
        <div className="flex h-8 items-center gap-2 border-b border-[var(--t3-border)] pb-1.5 text-sm">
          <span className="text-t3-muted">{selects[0]?.label ?? "Options"}</span>
          <span className="ms-auto min-w-0 truncate text-xs text-t3-muted">{modelLabel}</span>
        </div>
      </div>
      <div className="panel-scroll flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pt-2.5 pb-1.5">
        {selects.length === 0 && <p className="flex h-8 items-center px-2 text-sm text-t3-muted">No effort levels</p>}
        {selects.map((descriptor, index) => (
          <div key={descriptor.id} role="radiogroup" aria-label={descriptor.label} className="flex flex-col gap-0.5">
            {index > 0 && (
              <p className="px-2 pt-1.5 pb-1 text-xs font-medium text-t3-muted">{descriptor.label}</p>
            )}
            {selectableChoices(descriptor).map((choice) => {
              const selected = descriptor.currentValue === choice.id;

              return (
                <button
                  key={choice.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  title={choice.description}
                  disabled={options.saving !== null}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => options.write(descriptor.id, choice.id)}
                  className="flex h-8 w-full shrink-0 cursor-pointer items-center gap-2 rounded-sm px-2 text-left text-sm text-t3-fg hover:bg-[color-mix(in_srgb,var(--t3-foreground)_9%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--t3-foreground)_9%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70 disabled:cursor-not-allowed disabled:opacity-64"
                >
                  <span className="min-w-0 flex-1 truncate">{choice.label}</span>
                  {options.saving === `${descriptor.id}:${choice.id}` ? (
                    <LoaderCircle size={14} className="animate-spin text-t3-muted" />
                  ) : selected ? (
                    <Check size={14} />
                  ) : (
                    choice.isDefault === true && <span className="text-xs text-[color-mix(in_srgb,var(--t3-muted-foreground)_70%,transparent)]">Default</span>
                  )}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}

const SEGMENT =
  "flex h-6 items-center justify-center gap-1 px-2 text-xs text-t3-muted outline-none first:rounded-l-md last:rounded-r-md hover:text-t3-fg data-[checked=true]:bg-[color-mix(in_srgb,var(--t3-input)_72%,transparent)] data-[checked=true]:text-t3-fg";

/** The picker's footer bar: fast mode as Standard / Fast, and every other toggle as one pressed segment. */
export function EffortFooter({ options }: { options: ModelOptions }) {
  const toggles = options.descriptors.filter((descriptor) => descriptor.type === "boolean");

  if (toggles.length === 0 && options.error === null) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[var(--t3-border)] bg-[color-mix(in_srgb,var(--t3-foreground)_4%,transparent)] px-3 py-2">
      {toggles.map((toggle) =>
        toggle.id === FAST_MODE ? (
          <div key={toggle.id} role="radiogroup" aria-label={toggle.label} className="flex rounded-lg bg-[color-mix(in_srgb,var(--t3-input)_40%,transparent)] p-0.5">
            {([false, true] as const).map((value) => (
              <button
                key={String(value)}
                type="button"
                role="radio"
                aria-checked={(toggle.currentValue === true) === value}
                data-checked={(toggle.currentValue === true) === value}
                disabled={options.saving !== null}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => options.write(toggle.id, value)}
                className={SEGMENT}
              >
                {value && <Zap size={12} className="fill-current" />}
                {value ? "Fast" : "Standard"}
              </button>
            ))}
          </div>
        ) : (
          <div key={toggle.id} className="flex rounded-lg bg-[color-mix(in_srgb,var(--t3-input)_40%,transparent)] p-0.5">
            <button
              type="button"
              aria-pressed={toggle.currentValue === true}
              data-checked={toggle.currentValue === true}
              title={toggle.description}
              disabled={options.saving !== null}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => options.write(toggle.id, toggle.currentValue !== true)}
              className={SEGMENT}
            >
              {toggle.id === ULTRACODE && <Workflow size={12} />}
              {toggle.label}
            </button>
          </div>
        ),
      )}
      {options.error !== null && <p className="w-full text-xs whitespace-pre-wrap text-[var(--t3-error-foreground)]">{options.error}</p>}
    </div>
  );
}
