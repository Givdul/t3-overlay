import type { StreamHandlers } from "./rpc";

/** Erases a stream handler's value type so heterogeneous streams can share one map. */
export function eraseStreamHandlers<V>(handlers: StreamHandlers<V>): StreamHandlers<unknown> {
  return handlers as StreamHandlers<unknown>;
}
