---
description: Read before writing XState v6 machines, durable execution code, or graph tooling.
---

# XState v6 guide

XState v6 (`6.0.0-beta.5`) is the runtime and canonical definition format for every Zedflow machine.
Read the official XState v6 guide before duplicating any state-machine concept in Zedflow.

## Official and local sources

- Online guide: `https://stately.ai/docs/xstate/v6`
- Local submodule guide: `references/stately/xstate/docs/`
- Durable execution source: `references/stately/xstate/packages/core/src/durable/index.ts`
- Local graph library: `references/stately/graph/` (`@statelyai/graph`)

Read [references.md](references.md) for commands that inspect submodule pins and API tags.

## Exact `xstate/durable` boundary

XState v6 durable execution runs strictly in memory.
`@zf/storage` owns all disk I/O, locking, and trace persistence around it.

| Concern | `xstate/durable` (`6.0.0-beta.5`) | `@zf/storage` |
|---|---|---|
| Deterministic transitions | Computes next snapshot and step queue (`enq.step()`). | Never alters transition semantics. |
| Checkpoints | Produces serializable `{ snapshot, nextTransitionIndex, inbox }` via `durable.checkpoint(state)`. | Persists checkpoints atomically via `CheckpointBackend` (`fs-backend` or `memory-backend`). |
| Restoration | Restores an actor from a checkpoint via `restoreActor()`. | Loads the latest valid checkpoint and hands it to XState. |
| Timers | Tracks logical timer `occurrence` and `scheduledAt` timestamps. | Schedules host wakeups and delivers timer events on resume. |
| Inspection | Emits native in-process `inspect()` events. | Appends enriched frames to local JSONL trace files (`jsonl-sink`). |

## Machine authoring rules for XState v6

1. Define machines with native `setup({ types, actors, actions, guards }).createMachine(...)`.
2. Keep `context` strictly JSON-serializable so every checkpoint restores cleanly.
3. Inject live services (models, tools, storage readers) through `machine.provide(...)` or actor bindings, never inside `context`.
4. Name actions and guards outside `createMachine` when they exceed 3 lines (`zf/max-machine-config-function-lines`).
5. Use `@statelyai/graph` (`fromXStateMachine`) for local graph export, validation, and path analysis.
6. Never import `@statelyai/sdk`; `vite.config.ts` and `dependency-direction.test.ts` block it.
