import type { WireLaunchReply } from "./draft";
import type { WireReply, WireServerConfig } from "./panel";
import { commandFrame, connect, type T3Rpc, type ThreadCommand } from "./rpc";
import type { T3Server } from "./t3";

// This PC's one `/ws` socket, shared by the shell feed, the panel's thread stream, the draft and the
// sidebar's actions, as T3's own web client shares one. The socket opens on first use and again after it
// drops: whoever asks next reopens it, on their own backoff, so this module never reconnects on its own.

/** Every reply shape a caller of the shared socket reads. */
export type LocalReply = WireReply | WireLaunchReply;

/** A command T3 has not accepted within this long failed, as T3's own client gives up on one. */
const COMMAND_TIMEOUT_MS = 10_000;

/**
 * One value of `subscribeServerConfig` (packages/contracts/src/server.ts, ServerConfigStreamEvent):
 * a full config first, then the slices that changed. Other event types carry nothing the overlay reads.
 */
type WireConfigEvent =
  | { type: "snapshot"; config: WireServerConfig }
  | { type: "settingsUpdated"; payload: { settings: WireServerConfig["settings"] } }
  | { type: "providerStatuses"; payload: { providers: WireServerConfig["providers"] } }
  | { type: string };

export interface LocalConnection {
  /** The shared socket, opened on first use and after a drop. Throws AuthExpiredError on a rejected token. */
  rpc(): Promise<T3Rpc<LocalReply>>;
  /** T3's config as its stream last pushed it; `server.getConfig` until the stream's first snapshot. */
  config(): Promise<WireServerConfig>;
  /** One orchestration command, resolved once T3 has accepted it. */
  dispatch(command: ThreadCommand): Promise<void>;
  /** Closes the socket for good: a new token or server gets a new connection. */
  close(): void;
}

export function openLocal(server: T3Server, token: string): LocalConnection {
  let socket: Promise<T3Rpc<LocalReply>> | null = null;
  let config: WireServerConfig | null = null;
  /** Bumped by every open and close, so a late socket or a stale stream recognises itself. */
  let generation = 0;
  let closed = false;

  function rpc(): Promise<T3Rpc<LocalReply>> {
    if (closed) return Promise.reject(new Error("T3 is not connected"));

    if (socket === null) {
      generation += 1;
      const opening = open(generation);
      socket = opening;
      // A failed open leaves the next caller to try again.
      opening.catch(() => {
        if (socket === opening) socket = null;
      });
    }

    return socket;
  }

  async function open(current: number): Promise<T3Rpc<LocalReply>> {
    const connection = await connect<LocalReply>(server, token);

    if (closed) {
      connection.close();

      throw new Error("T3 is not connected");
    }

    // The socket dropped: its config is stale, and the next caller opens a new one.
    connection.onClose(() => {
      if (generation !== current) return;
      socket = null;
      config = null;
    });

    // T3 pushes its config on this stream, so providers and settings stay current without a read per use.
    // A server that refuses the stream leaves `config()` reading `server.getConfig` instead.
    connection.stream<WireConfigEvent>("subscribeServerConfig", { omitKeybindings: true }, {
      onValue: (event) => {
        if (generation === current) config = foldConfig(config, event);
      },
      onClose: (reason) => {
        if (generation === current && reason !== "stream stopped") console.warn("[local] config stream closed:", reason);
      },
    });

    return connection;
  }

  return {
    rpc,
    async config() {
      const connection = await rpc();

      return config ?? (await connection.request<WireServerConfig>("server.getConfig", {}));
    },
    async dispatch(command) {
      const connection = await rpc();
      let timeout: NodeJS.Timeout | undefined;

      try {
        await new Promise<void>((resolve, reject) => {
          timeout = setTimeout(() => reject(new Error(`${command.type}: no answer from T3`)), COMMAND_TIMEOUT_MS);
          connection.command("orchestration.dispatchCommand", commandFrame(command)).then(resolve, reject);
        });
      } finally {
        clearTimeout(timeout);
      }
    },
    close() {
      closed = true;
      generation += 1;
      const current = socket;
      socket = null;
      config = null;
      // An open still in flight closes itself once it lands; a failed one has nothing to close.
      current?.then(
        (connection) => connection.close(),
        () => undefined,
      );
    },
  };
}

/** One stream value folded into the config: a snapshot replaces it, an update replaces its slice. */
function foldConfig(config: WireServerConfig | null, event: WireConfigEvent): WireServerConfig | null {
  if ("config" in event) return event.config;

  if (config === null || !("payload" in event)) return config;

  if ("settings" in event.payload) return { ...config, settings: event.payload.settings };

  if ("providers" in event.payload) return { ...config, providers: event.payload.providers };

  return config;
}
