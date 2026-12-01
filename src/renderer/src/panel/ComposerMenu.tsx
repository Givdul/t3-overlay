import { FileText, Folder, Sparkles } from "lucide-react";
import type { ComposerMenuItem, ComposerMenuState } from "./useComposerMenu";

// The composer's suggestion drawer: T3's own `/`, `$` and `@` menus, attached to the card's top edge
// and rising from behind it (apps/web/src/components/chat/ComposerCommandMenu.tsx, ComposerBanner.tsx).
// The composer keeps the keyboard; hovering a row moves the highlight, and the pick is the composer's.

interface ComposerMenuProps {
  menu: ComposerMenuState;
  onPick: (item: ComposerMenuItem) => void;
}

export function ComposerMenu({ menu, onPick }: ComposerMenuProps) {
  return (
    <div className="absolute inset-x-[1.375rem] bottom-full z-0 -mb-[calc(1rem+1px)] overflow-hidden rounded-t-2xl border border-b-0 border-[var(--t3-composer-outline)] bg-[color-mix(in_srgb,var(--t3-surface-raised)_82%,transparent)] pb-[calc(1rem+1px)] shadow-[var(--t3-shadow-composer)] backdrop-blur-[var(--t3-glass-blur)] backdrop-saturate-[var(--t3-glass-saturation)]">
      <div
        role="listbox"
        aria-label={menu.kind === "slash" ? "Commands" : menu.kind === "skill" ? "Skills" : "Files and folders"}
        data-composer-menu-list
        className="panel-scroll max-h-[min(18rem,40vh)] overflow-y-auto p-1"
      >
        {menu.items.length === 0 ? (
          <p className="px-5 pt-3.5 pb-7 text-xs text-t3-muted">{menu.emptyText}</p>
        ) : (
          menu.items.map((item) => (
            <ComposerMenuRow
              key={item.id}
              item={item}
              active={item.id === menu.activeId}
              onPick={onPick}
              onHighlight={menu.highlight}
            />
          ))
        )}
      </div>
    </div>
  );
}

function ComposerMenuRow(props: {
  item: ComposerMenuItem;
  active: boolean;
  onPick: (item: ComposerMenuItem) => void;
  onHighlight: (itemId: string) => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={props.active}
      // The row Enter would pick is kept in view; a ref callback runs whenever that row changes.
      ref={props.active ? revealActive : undefined}
      onMouseMove={() => {
        if (!props.active) props.onHighlight(props.item.id);
      }}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => props.onPick(props.item)}
      className={`flex min-h-8 w-full items-center gap-2 rounded-lg px-4 py-1.5 text-left ${props.active ? "bg-t3-accent" : ""}`}
    >
      <ItemIcon kind={props.item.kind} />
      <span className="min-w-0 max-w-[45%] shrink-0 truncate text-xs font-medium text-t3-fg">
        {props.item.label.startsWith("/skill:") ? (
          <>
            <span className="text-t3-muted">/skill:</span>
            {props.item.label.slice("/skill:".length)}
          </>
        ) : (
          props.item.label
        )}
      </span>
      {props.item.description !== "" && <span className="min-w-0 flex-1 truncate text-xs text-t3-muted">{props.item.description}</span>}
      {props.item.badge !== undefined && (
        <span className="ms-auto shrink-0 rounded-sm bg-t3-accent px-1.5 py-px text-[10px] text-t3-muted">
          {props.item.badge}
        </span>
      )}
    </button>
  );
}

/** Commands carry no icon in T3's menu; a file, a folder and a skill keep theirs. */
function ItemIcon({ kind }: { kind: ComposerMenuItem["kind"] }) {
  if (kind === "file") return <FileText size={16} className="shrink-0 text-t3-muted" />;

  if (kind === "directory") return <Folder size={16} className="shrink-0 text-t3-muted" />;

  if (kind === "skill") return <Sparkles size={16} className="shrink-0 text-t3-muted" />;

  return null;
}

function revealActive(node: HTMLButtonElement | null) {
  const list = node?.closest("[data-composer-menu-list]");

  if (!(list instanceof HTMLElement) || node === null) return;

  // Scroll the menu alone: scrollIntoView would move every scrollable box on the way up.
  const row = node.getBoundingClientRect();
  const box = list.getBoundingClientRect();

  if (row.top < box.top) list.scrollTop -= box.top - row.top;
  else if (row.bottom > box.bottom) list.scrollTop += row.bottom - box.bottom;
}
