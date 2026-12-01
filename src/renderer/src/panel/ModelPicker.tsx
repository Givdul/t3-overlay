import { Check, LayoutGrid, LoaderCircle, Search } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { PanelModel, PanelModelOption, PanelModelProvider, PanelModelSelection } from "../../../shared/panel";
import { EffortColumn, EffortFooter, EffortSuffix, useModelOptions } from "./EffortPanel";
import { findModel } from "./modelTraits";
import { ProviderIcon } from "./ProviderIcon";
import type { ModelCatalog } from "./useModelCatalog";
import { usePopoverDismiss } from "./usePopoverDismiss";

// The composer's model control, as T3's unified model and effort picker draws it
// (apps/web/src/components/chat/ProviderModelPicker.tsx, ModelPickerContent.tsx, ModelPickerSidebar.tsx):
// the trigger names the provider, model and effort; the popup lists providers on a rail, the models with
// a search, and docks the model's options beside them. A model pick dispatches `thread.model-selection.set`
// (packages/client-runtime/src/operations/commands.ts, updateThreadMetadata), so T3 shows it on the thread.

interface ModelPickerProps {
  /** The catalog the composer read once for this thread. */
  catalog: ModelCatalog;
  /** The thread's model, from its projection. */
  current: PanelModelSelection;
  /** Whether the model's options are offered; another machine's thread cannot take them. */
  traits: boolean;
  /** The popup's open state, which the composer also moves from its `/model` command. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The draft composer picks the model its new thread starts on; an open thread switches through main. */
  onPick?: ((selection: PanelModelSelection) => void) | undefined;
  /** The draft keeps the model's options for the thread it creates; an open thread writes through main. */
  onPickOptions?: ((options: PanelModelOption[]) => void) | undefined;
}

export function ModelPicker({ catalog, current, traits, open, onOpenChange, onPick, onPickOptions }: ModelPickerProps) {
  const [saving, setSaving] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /** The rail's provider; null lists every one. */
  const [railPick, setRail] = useState<string | null>(current.instanceId);

  function close() {
    setQuery("");
    setRail(current.instanceId);
    onOpenChange(false);
  }

  const anchor = usePopoverDismiss(open, close);
  const groups = withCurrent(catalog.providers, current);
  const named = findModel(catalog.providers, current);
  const provider = named?.provider ?? groups.find((group) => group.instanceId === current.instanceId) ?? null;
  // Until the catalog arrives the slug stands in for the model's name.
  const modelLabel = named === null ? current.model : label(named.model, named.provider.displayName);
  const options = useModelOptions(traits ? (named?.model ?? null) : null, current, onPickOptions);
  const docked = traits && options.descriptors.length > 0;
  const rail = groups.some((group) => group.instanceId === railPick) ? railPick : null;
  const search = query.trim().toLowerCase();

  const shown = groups
    .filter((group) => search !== "" || rail === null || group.instanceId === rail)
    .map((group) => ({
      ...group,
      models: group.models.filter((model) => search === "" || `${group.displayName} ${model.name} ${model.slug}`.toLowerCase().includes(search)),
    }))
    .filter((group) => group.models.length > 0);

  function toggle() {
    catalog.reportError(null);

    if (open) {
      close();

      return;
    }

    setQuery("");
    setRail(current.instanceId);
    onOpenChange(true);
  }

  async function pick(instanceId: string, model: string, key: string) {
    if (saving !== null) return;

    if (current.instanceId === instanceId && current.model === model) {
      close();

      return;
    }

    // A draft has no thread to switch yet: it carries the pick into the thread it creates.
    if (onPick !== undefined) {
      onPick({ instanceId, model });
      close();

      return;
    }

    setSaving(key);
    catalog.reportError(null);

    const reply = await window.overlay.panel({ type: "setModel", instanceId, model });

    setSaving(null);

    if (!reply.ok) {
      catalog.reportError(reply.error);

      return;
    }

    close();
  }

  return (
    <div ref={anchor} className="flex min-w-0">
      <button
        type="button"
        title={provider === null ? modelLabel : `${provider.displayName} · ${modelLabel}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-open={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggle}
        className="group/model-trigger flex h-7 min-w-0 items-center gap-1.5 rounded-[var(--t3-control-radius)] px-2 text-sm font-medium whitespace-nowrap text-[color-mix(in_srgb,var(--t3-foreground)_80%,transparent)] hover:bg-t3-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70 hover:text-t3-fg data-[open=true]:bg-t3-accent data-[open=true]:text-t3-fg"
      >
        <ProviderIcon driver={provider?.driver} name={provider?.displayName ?? current.instanceId} />
        <span className="max-w-56 min-w-0 truncate">{modelLabel}</span>
        {traits && <EffortSuffix descriptors={options.descriptors} />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Model"
          className="t3-dropdown-glass absolute right-0 bottom-full z-30 mb-1.5 flex max-h-[min(21.625rem,55vh)] w-[min(100%,32rem)] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg shadow-[var(--t3-shadow-dropdown)]"
        >
          <div className="flex min-h-0 flex-1 flex-col @min-[460px]/composer-surface:flex-row">
            <div className="flex min-h-0 min-w-0 flex-1">
              {groups.length > 1 && search === "" && (
                <div className="w-11 shrink-0 overflow-hidden border-r border-[var(--t3-border)] bg-t3-fg/[0.03]">
                  <div className="h-full overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                    <div className="relative flex min-h-full flex-col gap-1 p-1">
                      <RailButton active={rail === null} title="All providers" onClick={() => setRail(null)}>
                        <LayoutGrid size={16} className="text-t3-muted" />
                      </RailButton>
                      {groups.map((group) => (
                        <RailButton key={group.instanceId} active={rail === group.instanceId} title={group.displayName} onClick={() => setRail(group.instanceId)}>
                          <ProviderIcon driver={group.driver} name={group.displayName} className="size-5" />
                        </RailButton>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-t3-fg/[0.02]">
                <div className="shrink-0 px-3 pt-2.5">
                  <label className="flex h-8 items-center gap-2 border-b border-[var(--t3-border)] pb-1.5 text-sm">
                    <Search size={14} className="shrink-0 text-t3-muted" />
                    <input
                      // The search takes the keys while the popup is open; the composer gets them back on close.
                      autoFocus
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search models..."
                      className="min-w-0 flex-1 bg-transparent text-t3-fg outline-none select-text placeholder:text-t3-muted"
                    />
                  </label>
                </div>
                <div role="listbox" aria-label="Models" className="panel-scroll min-h-0 flex-1 overflow-y-auto px-2 pt-2.5 pb-1.5">
                  {shown.length === 0 ? (
                    <p className="flex h-8 items-center px-2 text-sm text-t3-muted">
                      {catalog.providers === null ? "Loading models…" : search !== "" ? "No models found" : "No models are available"}
                    </p>
                  ) : (
                    shown.map((group) => (
                      <div key={group.instanceId}>
                        {(rail === null || search !== "") && <p className="px-2 pt-1.5 pb-1 text-xs font-medium text-t3-muted">{group.displayName}</p>}
                        {group.models.map((model) => {
                          const selected = current.instanceId === group.instanceId && current.model === model.slug;
                          const key = `${group.instanceId}:${model.slug}`;

                          return (
                            <button
                              key={key}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              disabled={saving !== null}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => void pick(group.instanceId, model.slug, key)}
                              className="flex min-h-8 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm text-t3-fg hover:bg-[color-mix(in_srgb,var(--t3-foreground)_9%,transparent)] disabled:opacity-64 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70"
                            >
                              <ProviderIcon driver={group.driver} name={group.displayName} />
                              <span className="min-w-0 flex-1 truncate">{label(model, group.displayName)}</span>
                              {model.subProvider !== undefined && (
                                <span className="shrink-0 truncate text-xs text-[color-mix(in_srgb,var(--t3-muted-foreground)_70%,transparent)]">{model.subProvider}</span>
                              )}
                              {model.badge === "new" && (
                                <span className="shrink-0 rounded-sm bg-[color-mix(in_srgb,var(--t3-info-foreground)_15%,transparent)] px-1 text-[10px] font-medium text-[var(--t3-info-foreground)]">
                                  New
                                </span>
                              )}
                              {model.isLegacy === true && <span className="shrink-0 text-xs text-t3-muted">Legacy</span>}
                              {saving === key ? (
                                <LoaderCircle size={14} className="shrink-0 animate-spin text-t3-muted" />
                              ) : (
                                selected && <Check size={14} className="shrink-0" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
            {docked && (
              <div className="flex max-h-40 min-h-0 shrink-0 flex-col border-t border-[var(--t3-border)] @min-[460px]/composer-surface:max-h-none @min-[460px]/composer-surface:w-48 bg-t3-fg/[0.02] @min-[460px]/composer-surface:border-t-0 @min-[460px]/composer-surface:border-l">
                <EffortColumn options={options} modelLabel={modelLabel} />
              </div>
            )}
          </div>
          {docked && <EffortFooter options={options} />}
          {catalog.error !== null && (
            <p className="border-t border-[var(--t3-border)] px-3 py-2 text-xs whitespace-pre-wrap text-[var(--t3-error-foreground)]">{catalog.error}</p>
          )}
        </div>
      )}
    </div>
  );
}

/** One provider on the rail; the selected one carries T3's primary pill on its edge. */
function RailButton(props: { active: boolean; title: string; onClick(): void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={props.title}
      aria-label={props.title}
      aria-pressed={props.active}
      onMouseDown={(event) => event.preventDefault()}
      onClick={props.onClick}
      className={`relative flex aspect-square w-full shrink-0 items-center justify-center rounded-md transition-colors hover:bg-t3-fg/10 focus-visible:bg-t3-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70 ${props.active ? "bg-t3-fg/10" : ""}`}
    >
      {props.active && <span aria-hidden className="absolute top-1/2 -right-1 h-5 w-[3px] -translate-y-1/2 rounded-full bg-[var(--t3-primary)]" />}
      {props.children}
    </button>
  );
}

/** "Claude Opus 5.5" under Claude reads "Opus 5.5", as T3's own labels do (providerIconUtils.ts). */
function label(model: PanelModel, providerName: string): string {
  const short = model.shortName ?? model.name;
  const prefix = `${providerName} `;

  return short.toLowerCase().startsWith(prefix.toLowerCase()) && short.length > prefix.length ? short.slice(prefix.length) : short;
}

/** Older models sit after the current ones, as they do behind T3's "Show more". */
function withCurrent(providers: PanelModelProvider[] | null, current: PanelModelSelection): PanelModelProvider[] {
  if (providers === null) return [];

  return providers.map((provider) => {
    const models = [...provider.models].sort((left, right) => Number(left.isLegacy === true) - Number(right.isLegacy === true));

    // A selection the catalog no longer lists (a hidden or retired model) stays visible, so the list
    // marks it instead of showing no current row at all.
    if (current.instanceId === provider.instanceId && !models.some((model) => model.slug === current.model)) {
      models.unshift({ slug: current.model, name: current.model, options: [] });
    }

    return { ...provider, models };
  });
}
