import { useEffect, useState, type RefObject } from "react";
import type {
  PanelAttachment,
  PanelCreateReply,
  PanelDraft,
  PanelDraftCommand,
  PanelModelOption,
  PanelModelSelection,
  PanelProject,
  PanelReply,
} from "../../../shared/panel";

// The new-thread draft: the projects T3's shell knows, and the picks the composer makes before a thread
// exists. Main creates the thread and opens the panel on it; this holds only the draft, so closing the
// panel abandons it without anything reaching T3.

export interface NewThreadDraft {
  /** Null until the server's answer arrives. */
  info: PanelDraft | null;
  error: string | null;
  /** The machine the thread starts on: another machine's environmentId, or null for this PC. */
  machine: string | null;
  project: PanelProject | null;
  model: PanelModelSelection | null;
  /** The permission mode the new thread starts in; the project's own default until the draft picks one. */
  runtimeMode: string | null;
  /** "default", or "plan" while the draft's plan toggle is on. */
  interactionMode: string;
  /** Moves the draft to another machine, which reads that machine's projects and models afresh. */
  selectMachine(environmentId: string | null): void;
  selectProject(project: PanelProject): void;
  selectModel(model: PanelModelSelection): void;
  /** Keeps the model's options, e.g. a reasoning effort, for the thread the draft creates. */
  selectModelOptions(options: PanelModelOption[]): void;
  selectRuntimeMode(mode: string): void;
  setPlanMode(plan: boolean): void;
  /** Creates the thread with its first turn, through main. */
  create(text: string, attachments: PanelAttachment[]): Promise<PanelCreateReply | PanelReply>;
  retry(): void;
}

/** Puts the caret in the draft's composer as soon as T3's answer has drawn it. */
export function useDraftFocus(ready: boolean, handle: RefObject<{ focus(): void } | null>) {
  useEffect(() => {
    if (!ready) return;

    handle.current?.focus();
  }, [ready, handle]);
}

export function useNewThreadDraft(active: boolean, reachableMachineIds: string[] = []): NewThreadDraft {
  const [info, setInfo] = useState<PanelDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedMachine, setMachine] = useState<string | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [picked, setPicked] = useState<PanelModelSelection | null>(null);
  const [pickedRuntimeMode, setPickedRuntimeMode] = useState<string | null>(null);
  const [planMode, setPlanMode] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // If the selected remote machine drops offline while the draft is open, fall back to This PC.
  const machine = selectedMachine !== null && reachableMachineIds.includes(selectedMachine) ? selectedMachine : null;

  // A draft opened again starts on this PC, as its first draft did.
  useEffect(() => {
    if (!active) setMachine(null);
  }, [active]);

  // A draft opened again, or moved to another machine, starts from the newest thread's project there,
  // not the last draft's pick.
  useEffect(() => {
    if (!active) return;

    let live = true;
    setInfo(null);
    setError(null);
    setProjectId(null);
    setPicked(null);
    setPickedRuntimeMode(null);
    setPlanMode(false);

    const command: Extract<PanelDraftCommand, { type: "draft" }> = { type: "draft" };

    if (machine !== null) command.environmentId = machine;

    void window.overlay.panel(command).then((reply) => {
      if (!live) return;

      if (!reply.ok || !("draft" in reply)) {
        setError(reply.ok ? "T3 did not return the projects" : reply.error);

        return;
      }

      setInfo(reply.draft);
      setProjectId(reply.draft.defaultProjectId);
    });

    return () => {
      live = false;
    };
  }, [active, attempt, machine]);

  const project = info?.projects.find((candidate) => candidate.projectId === projectId) ?? info?.projects[0] ?? null;

  // The project's own default leads, then T3's, as its web draft seeds a new thread's model
  // (apps/web/src/lib/seedDraftModelSelection.ts); a pick holds until another project is chosen.
  const model = picked ?? project?.defaultModelSelection ?? info?.defaultModelSelection ?? null;

  // The permission mode follows the project the same way, starting from its own default; plan mode is the
  // draft's toggle, and T3 starts a thread in default mode (providerPolicy.ts, DEFAULT_PROVIDER_INTERACTION_MODE).
  const runtimeMode = pickedRuntimeMode ?? project?.defaultRuntimeMode ?? info?.defaultRuntimeMode ?? null;
  const interactionMode = planMode ? "plan" : "default";

  async function create(text: string, attachments: PanelAttachment[]): Promise<PanelCreateReply | PanelReply> {
    if (project === null) return { ok: false, error: "T3 has no project to start a thread in" };

    if (model === null) return { ok: false, error: "T3 has no model to start a thread on" };

    if (runtimeMode === null) return { ok: false, error: "T3 has no permission mode to start a thread in" };

    const command: Extract<PanelDraftCommand, { type: "create" }> = {
      type: "create",
      projectId: project.projectId,
      modelSelection: model,
      runtimeMode,
      interactionMode,
      text,
      attachments,
    };

    if (machine !== null) command.environmentId = machine;

    return window.overlay.panel(command);
  }

  return {
    info,
    error,
    machine,
    project,
    model,
    runtimeMode,
    interactionMode,
    selectMachine(next) {
      // The draft's read resets the project and the picks once the other machine answers.
      setMachine(next);
    },
    selectProject(next) {
      setProjectId(next.projectId);
      // The new project's own defaults apply until the user picks a model or a mode again.
      setPicked(null);
      setPickedRuntimeMode(null);
    },
    selectModel: setPicked,
    selectModelOptions(options) {
      if (model === null) return;

      setPicked({ ...model, options });
    },
    selectRuntimeMode: setPickedRuntimeMode,
    setPlanMode,
    create,
    retry() {
      setAttempt((value) => value + 1);
    },
  };
}
