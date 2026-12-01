import { Check, CircleDashed } from "lucide-react";
import { useState } from "react";
import type { PanelProject } from "../../../shared/panel";
import { ProjectGlyph } from "../ThreadIcon";
import { usePopoverDismiss } from "./usePopoverDismiss";

// The draft composer's project control, in the status row where an open thread's project and machine
// show: the project T3 will start the new thread in, and the projects its shell knows. T3's own draft
// leads with the same choice above its composer (apps/web/src/components/chat/DraftHeroHeadline.tsx).

interface ProjectPickerProps {
  projects: PanelProject[];
  /** Null while the server's answer is on its way. */
  current: PanelProject | null;
  onSelect(project: PanelProject): void;
}

export function ProjectPicker({ projects, current, onSelect }: ProjectPickerProps) {
  const [open, setOpen] = useState(false);
  const anchor = usePopoverDismiss(open, () => setOpen(false));

  return (
    <div ref={anchor} className="relative flex min-w-0">
      <button
        type="button"
        title={current === null ? "Choose a project" : `New thread in ${projectName(current)}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        data-open={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((value) => !value)}
        className="flex h-6 min-w-0 items-center gap-1 rounded-[var(--t3-control-radius)] px-1.5 text-xs whitespace-nowrap text-t3-muted hover:bg-t3-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70 hover:text-t3-fg data-[open=true]:bg-t3-accent data-[open=true]:text-t3-fg"
      >
        <ProjectMark project={current} size={12} />
        <span className="min-w-0 truncate">{current === null ? "Choose a project" : projectName(current)}</span>
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Project"
          className="t3-dropdown-glass absolute bottom-full left-0 z-30 mb-1.5 w-[230px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg shadow-[var(--t3-shadow-dropdown)]"
        >
          <div className="panel-scroll max-h-[min(16rem,55vh)] overflow-y-auto p-1">
            {projects.map((project) => {
              const selected = project.projectId === current?.projectId;

              return (
                <button
                  key={project.projectId}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    onSelect(project);
                    setOpen(false);
                  }}
                  className="flex min-h-8 w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-sm text-t3-fg hover:bg-[color-mix(in_srgb,var(--t3-foreground)_9%,transparent)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--t3-primary)]/70"
                >
                  <ProjectMark project={project} size={16} />
                  <span className="min-w-0 flex-1 truncate">{projectName(project)}</span>
                  {selected && <Check size={14} className="shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** T3's scratch workspace is the picker's "No project"; it has no project glyph to draw. */
function projectName(project: PanelProject): string {
  return project.scratch ? "No project" : project.title;
}

function ProjectMark({ project, size }: { project: PanelProject | null; size: number }) {
  if (project === null || project.scratch) return <CircleDashed size={size} className="shrink-0 text-t3-muted" />;

  return <ProjectGlyph icon={project.icon} size={size} />;
}
