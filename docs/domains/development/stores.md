---
description: Read when you seed a store, choose its owner or restore an embedded actor.
---

# Give a store one owner

Use `defineStore` from `@zf/kit` for an [actor](../product/terms/actor/TERM.md) whose main job is keeping data.
Read the [upstream store contract](references.md#upstream-references) for handlers and schemas.
Use a [machine](../product/terms/machine/TERM.md) when control flow needs explicit states.

## Configure a seed

Export a factory from a TypeScript module in your project.
Choose defaults when composing the owner.
Pass overrides at invocation.

```ts [host]
import { defineStore } from '@zf/kit';
import { setup } from 'xstate';

type Counter = Readonly<{ count: number }>;
const createCounter = (seed: Counter) => defineStore({
  context: (input: Partial<Counter> = {}): Counter => ({ ...seed, ...input }),
  on: {
    add: (context: Counter, event: { by: number }) => ({ count: context.count + event.by }),
  },
});

const counter = createCounter({ count: 10 });
export const owner = setup({ actors: { counter } }).createMachine({
  id: 'owner',
  invoke: { id: 'counter', src: 'counter', input: { count: 2 } },
  on: {
    INCREMENT: (_, enq) => { enq.sendTo('counter', { type: 'add', by: 1 }); },
  },
});
```

Copy nested seed data inside the factory when instances need separate values.
Annotate handler context explicitly to preserve inference.
Keep services outside the seed.

## Choose the sharing boundary

| Owner | Where to read the value |
| --- | --- |
| In-memory parent | The parent can forward requests from descendants and reply with selected data. |
| Durable [run](../product/terms/run/TERM.md) | Read the embedded store snapshot from the owner. Code restores it from the parent checkpoint without calling the seed factory again. |
| Separately hosted child | Route requests explicitly to the owner. The child has its own execution boundary. |

## Gotchas

A separately hosted durable child has no native parent handle for `enq.sendTo(parent, request)`.
Do not wait for a reply through that handle: the request has no destination.
Read the embedded store snapshot directly during durable observation; the host does not forward its `onSnapshot` notifications.
