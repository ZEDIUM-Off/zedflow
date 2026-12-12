import { fromStore } from '@xstate/store';

/**
 * Defines native XState store actor logic, not a running singleton.
 *
 * This is the native `fromStore` API, including its event inference, schemas,
 * effects and input factories. Register the returned logic in `setup({ actors })`
 * and invoke it once in the owning machine. Select values from the actor's
 * snapshot context with ordinary typed functions and `actor.subscribe`.
 *
 * Keep configuration and seeds readonly. Use a context factory to copy a seed
 * and apply invocation input overrides; return new context from each handler.
 * Annotate handler context types explicitly: this upstream release can otherwise
 * widen inferred context to `any`.
 * Never put services or actor references in persisted context. Durable owners
 * embed this actor's state in their checkpoints: restoration does not rerun the
 * context factory. Read snapshots explicitly: durable execution does not deliver
 * `syncSnapshot`/`onSnapshot` notifications for this non-machine actor. This is
 * not independently persisted project-wide storage.
 * Native in-memory descendants share it by sending requests to the owner, which
 * forwards typed events and replies with selected values, not by creating another
 * store actor. Independently hosted durable descendants have no native parent
 * handle; they need an explicit host route to the owner run, not supplied here.
 *
 * @example
 * ```ts
 * const seed: Readonly<{ count: number }> = { count: 10 };
 * const counter = defineStore({
 *   context: (input: Partial<typeof seed> = {}) => ({ ...seed, ...input }),
 *   on: {
 *     add: (context: typeof seed, event: { by: number }) => ({
 *       ...context, count: context.count + event.by,
 *     }),
 *   },
 * });
 * // setup({ actors: { counter } }); invoke: { src: 'counter', input: { count: 2 } }
 * ```
 *
 * Requires the published `@xstate/store` 5.0.0-alpha.8: its native logic uses
 * tuple transitions compatible with XState 6.0.0-beta.11. The stable 4.x
 * release targets XState 5 and must not be substituted.
 */
export const defineStore: typeof fromStore = fromStore;
