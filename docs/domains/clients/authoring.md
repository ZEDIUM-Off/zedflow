---
description: Read when you expose selected state, events and named queries from a machine, actor or store.
---

# Define a client

Choose a [client contract](terms/client-contract/TERM.md) identifier independently of the [machine](../product/terms/machine/TERM.md) identifier.
Change the contract version when existing applications cannot interpret the new interface.
Keep the definition with your machine or share it through an ordinary package.

## Expose a counter

Put this example in `zedflow.config.ts` at a project root containing `.zedflow/`.
The snapshot schema accepts both live and restored values.
The projection selects `count` and leaves `internal` in [machine context](../product/terms/machine-context/TERM.md).

```ts [host]
import type { ActorSnapshot } from '@zf/client';
import { defineClientQuery, defineMachineClient, defineMachinePackage } from '@zf/kit';
import { setup, types } from 'xstate';
import { z } from 'zod';

const native = z.object({
  status: z.enum(['active', 'done', 'error', 'stopped']),
  value: z.string(),
  context: z.object({ count: z.number() }),
});
type View = ActorSnapshot<string, { readonly count: number }>;
export const client = defineMachineClient({
  id: 'counter', version: 1, snapshot: native,
  state: ({ value }: z.output<typeof native>) => value,
  status: ({ status }) => status,
  project: ({ context }: z.output<typeof native>) => ({ count: context.count }),
  events: { ADD: z.strictObject({ type: z.literal('ADD'), by: z.number().int() }) },
  commands: { add: (by: number) => ({ type: 'ADD' as const, by }) },
  queries: {
    matches: defineClientQuery({
      maxLimit: 1,
      args: z.strictObject({ minimum: z.number() }),
      read: ({ data }: View, { args }) => ({
        items: data.count >= args.minimum ? [data.count] : [],
      }),
    }),
  },
});
const counter = defineMachinePackage({
  id: 'counter', description: 'Count accepted increments', client,
  createLogic: () => setup({
    schemas: {
      context: types<{ count: number; internal: string }>(),
      events: { ADD: types<{ by: number }>() },
    },
  }).createMachine({
    id: 'counter', initial: 'ready', context: { count: 0, internal: 'local' },
    states: { ready: { on: {
      ADD: ({ context, event }) => ({ context: { ...context, count: context.count + event.by } }),
    } } },
  }),
});
export default { machines: { counter } };
```

Pass a live [actor](../product/terms/actor/TERM.md) to `client.connect(actor)` for a [direct view](reactivity.md).
Use `view.send(view.commands.add(2))` to send an event.
Read `view.queries.matches.get({ limit: 1, args: { minimum: 2 } })` to filter locally.
The [host](hosting.md) validates the same arguments for remote reads.
Use `defineQuery` from `@zf/client` for paging alone.

## Choose a profile

Use `defineActorClient` for custom logic or `defineStoreClient` for a [store](../development/stores.md).
Supply an `input` schema for public launch arguments.
Describe each entire event with its literal `type`.
Use `emitted` to project a notification or return `undefined` to omit it.
Direct connections receive only their own actor's emissions.

Start with `createModelCallClient(actor)` for model identity, stop reason and usage.
Use `createToolCallClient` or `createCodeCallClient` for outcome and duration.
Use `createClassifyCallClient` or `createImageCallClient` for model metadata.
`createStoreClient` exposes lifecycle only.
Define a separate projection for application data.

## Gotchas

A passive observer made XState report a child failure that its parent handled.
Direct clients inspect transitions by actor identity instead.
A throwing `logic.start` produced no transition notification.
Read `client.status.get()` explicitly after startup or call `client.resync()` after an unreported failure.
