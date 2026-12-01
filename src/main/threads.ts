import type { SidebarThread } from "../shared/types";
import type { LocalConnection } from "./local";
import { AuthExpiredError, type WirePayload } from "./rpc";
import { ShellModel, sortSidebar, type ShellItem, type ShellProject } from "./shell";
import type { T3Server } from "./t3";

export interface ThreadFeed {
  stop(): void;
}

export interface FeedOptions {
  server: T3Server;
  /** This PC's shared socket; the feed owns only its shell stream on it. */
  local: LocalConnection;
  onThreads: (threads: SidebarThread[]) => void;
  /** The shell's projects, which the panel's new-thread draft lists. */
  onProjects: (projects: ShellProject[]) => void;
  onAuthExpired: () => void;
  onLost: () => void;
}

/** Thread list for this PC only, from the local server's shell stream. */
export function startThreadFeed(options: FeedOptions): ThreadFeed {
  let stopStream: (() => void) | null = null;
  let stopped = false;

  void (async () => {
    try {
      // SAFETY: T3's environment descriptor always names its environmentId; label is optional.
      const descriptor = (await (await fetch(`${options.server.origin}/.well-known/t3/environment`)).json()) as {
        environmentId: string;
        label?: string;
      };

      const model = new ShellModel(descriptor.environmentId, descriptor.label ?? "This PC");
      const [config, rpc] = await Promise.all([options.local.config(), options.local.rpc()]);

      // Stopped while the socket was opening.
      if (stopped) return;

      // A server that can trim the shell leaves out what the sidebar would hide anyway; an older one
      // rejects fields it does not know, so each is only sent where T3 advertises it.
      const payload: WirePayload = {};

      if (config.shellOlderSettled === true) payload.omitOlderSettled = true;

      if (config.shellThreadFamilies === true) payload.omitIdleSubagents = true;

      stopStream = rpc.stream<ShellItem>("orchestration.subscribeShell", payload, {
        onValue: (value) => {
          if (stopped || !model.apply(value) || !model.hasSnapshot) return;

          options.onThreads(sortSidebar(model.sidebar()));
          options.onProjects(model.projectPicker());
        },
        onClose: (reason) => {
          console.warn("[t3] shell stream closed:", reason);
          if (!stopped) options.onLost();
        },
      });
    } catch (error) {
      if (stopped) return;

      if (error instanceof AuthExpiredError) options.onAuthExpired();
      else console.error("[t3] shell stream failed", error);
      options.onLost();
    }
  })();

  return {
    stop() {
      stopped = true;
      stopStream?.();
    },
  };
}
