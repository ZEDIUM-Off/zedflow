---
description: Read before you author native child machines, persistence code, or event validation.
---

# XState v6 guide

Code uses XState v6 as the canonical [machine](../product/terms/machine/TERM.md) format and execution runtime.
The agent reads the pinned local source before implementing a parallel state-machine mechanism.

## Sources

The agent starts with the [upstream guide](references.md#upstream-references) or `references/stately/xstate/docs/`.
The agent reads `references/stately/xstate/packages/core/src/durable/index.ts` for durability semantics.
Read the [reference guide](references.md) for pin inspection and API searches.

## Durability boundary

| Owner | Contract |
|---|---|
| `xstate/durable` | Code computes deterministic transitions, checkpoints, restoration effects, and durable steps in memory. |
| `@zf/durable` | Code persists checkpoints, journals effects, admits requests, holds execution leases, and writes inspection traces. |

Code saves checkpoints before executing effects.
Code journals committed results and enforces replay policy during restoration.
Code restores active async [actors](../product/terms/actor/TERM.md) and schedules logical timer wakeups.
Read the [architecture guide](architecture.md) for disk paths and the clean format break.

## Native child machines

The operator registers child machines through `setup({ actors: { worker } })`.
The operator references registered source names in `invoke` or `enq.spawn`.
Code rejects unregistered inline durable child machines because remote restoration requires a registered string `src`.

```ts
import { agentMachine } from '@zf/machines/agent';
import { setup, types } from 'xstate';

const worker = agentMachine.configure({ autoStop: true });
export const workflow = setup({
  schemas: { context: types<{ snapshots: number; reply: string }>() },
  actors: { worker },
}).createMachine({
  context: { snapshots: 0, reply: '' },
  initial: 'working',
  states: {
    working: {
      invoke: {
        id: 'researcher',
        src: 'worker',
        input: { prompt: 'Summarize changes' },
        syncSnapshot: true,
        onSnapshot: ({ context }) => ({
          context: { snapshots: context.snapshots + 1 },
        }),
        onDone: ({ output }) => ({
          target: 'done',
          context: { reply: output.lastReply },
        }),
      },
    },
    done: { type: 'final' },
  },
});
```

The operator binds kit actors before executing this workflow.
Code hosts each child `StateMachine` as an independent `DurableRunner` run.
Code creates one parent [run](../product/terms/run/TERM.md) plus one run per child machine, each with its own trace.
Code routes `enq.sendTo` through durable child execution.
Code forwards native snapshots when invocation observation or `syncSnapshot: true` requests them.

The operator spawns registered children with `enq.spawn('worker', { id: 'worker' })`.
The operator stops a child with `enq.stop(actorRef)`.
The operator accesses that reference through the action's `children` argument when needed.
The pinned beta exposes no `enq.stopChild(id)` method.

Code uses exact lifecycle event types `xstate.done.actor` and `xstate.error.actor`.
Code includes `actorId` and `sessionId` in these events rather than suffixing the actor identifier onto the type.
Code exposes invocation completion through `onDone` and failure through `onError`.
Code sends snapshot observations as `xstate.snapshot.actor` events.

## Checkpoints and restoration

Code preserves `embedChildren: true` when generating persisted snapshots.
Code rewrites only hosted child machine entries to native `remote: true` handles.
Code preserves `address`, registered `src`, `incarnation`, and applicable invocation or synchronization fields.
Code keeps active async actors embedded so restoration restarts their effects correctly.
Code reattaches child machine runs without repeating committed child effects.

The operator keeps context JSON-serializable and injects live services through actor bindings.
The operator stores functions, tool executors, and request hooks outside context.

## Event validation

The operator checks proposed events with `snapshot.check(event)`.
Code exposes rejection diagnostics rather than treating rejected events as successful transitions.
Code returns the native check result through `DurableRunner.send(...).checkResult`.
The operator inspects those diagnostics when a machine rejects an event.

## Local graph analysis

The operator uses `@statelyai/graph` for structural graph export and path analysis.
Code reads inspection events through in-process XState callbacks.
Code never imports `@statelyai/sdk` or sends run data to Stately cloud services.
