import { Effect, Layer } from "effect";
import { PersistedQueue } from "effect/persistence";

/**
 * SQL-backed persisted queue store. Initializing it creates the
 * `effect_queue` table and indexes; it does not start any worker.
 *
 * The store polls every queue from fibers it forks itself, which
 * would make a trace of every poll. They inherit this disabled tracer, while
 * `offer` and the job spans run in their callers' fibers and stay traced.
 *
 * An offer wakes this process's workers at once, so the poll only finds the
 * retries whose backoff has ended, up to `pollInterval` late. Polling every 5
 * seconds rather than every second cuts the idle server's CPU use, mostly
 * these polls: each claims with a new lock id inlined in its SQL, so SQLite
 * prepares it again.
 */
export const QueueStoreLive = Layer.effect(
  PersistedQueue.PersistedQueueStore,
  PersistedQueue.makeStoreSql({ pollInterval: "5 seconds" }).pipe(
    Effect.withTracerEnabled(false),
  ),
).pipe(Layer.orDie);

/** Store plus the queue factory, without any workers. */
export const QueueServicesLive = PersistedQueue.layer.pipe(
  Layer.provideMerge(QueueStoreLive),
);
