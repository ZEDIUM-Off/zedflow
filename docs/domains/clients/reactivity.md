---
description: Read when binding a local application to a custom actor without a transport.
---

# Observe a custom actor

Use `@zf/client` directly when the application and [actor](../product/terms/actor/TERM.md) share a process.
Choose observable fields in the adapter.
Keep event constructors pure and send their results explicitly.

```ts [host]
import { createActorClient, directActorSource, type DirectActor } from '@zf/client';

type Note = { version: number; text: string; internalId: string };
type Edit = { type: 'REPLACE'; text: string };

export const observe = (actor: DirectActor<Note, Edit>) => createActorClient({
  source: directActorSource(actor, {
    snapshot: ({ version, text }) => ({ version, status: 'active', state: 'editing', data: { text } }),
  }),
  queries: {},
  commands: { replace: (text: string): Edit => ({ type: 'REPLACE', text }) },
});
```

Increment the version when public data changes.
Keep projections immutable.
Use `client.data.select(data => data.text)` to subscribe to the text alone.
The first subscription receives the current value and opens a shared upstream subscription.
Call the returned disposer when the view closes.

## Interact

Construct `const event = client.commands.replace('Revised')`.
Use `await client.check(event)` for advisory feedback when available.
Use `await client.send(event)` to dispatch the event.
A check can become stale before dispatch.
Preserve partial acceptance when parallel regions disagree.

## Read a subset

Register named queries with `defineQuery`.
Filter, sort and page inside the projection.
Return at most the requested limit and a cursor when more items remain.
Use `.get(input)` for one result or `.watch(input)` for a reactive page.
Compare the returned versions before combining pages from a changing collection.

Use `client.emitted.on(type, listener)` for notifications.
Use `client.emitted.stream()` for an independently buffered reader.
Resynchronize from current state after a gap; only an explicit history can supply lost fragments.

## Connect to a host

Bind `projectClient(host, { projectId })` to a `ZedflowClient` to browse its machine definitions.
Use `connectRun(host, { projectId, runId })` to open a shared view.
The host delivers an initial snapshot before the promise resolves.
Subscribe to `view` for state and `updates` for transient events.
Disconnect and reattach after a `gap`.
Create a new view after replacing a host: versions belong to one host lifetime.
`disconnect()` ends pending update streams and leaves execution alone.
Return or abort standalone actor streams when the reader closes.

Pass a callback as the third argument of `connectRun` to receive updates during attachment.
The host can emit fragments after the initial snapshot but before the connection promise resolves.
Later listeners receive only new notifications.
