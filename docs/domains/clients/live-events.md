---
description: Read when an application must interact with a run during an asynchronous effect.
---

# Interact with an active execution

One runner owns the write lock for a [run](../product/terms/run/TERM.md).
Use that runner's `onLive` callback to receive a connection before initialization or restoration.
Other local clients can use `runner.attach(runId, logic)` with the same logic object.
Wait for a snapshot before reading the [machine](../product/terms/machine/TERM.md) state.

```ts [host]
import { DurableRunner, openMemoryBackend } from '@zf/durable';
import { setup, types } from 'xstate';

const logic = setup({ schemas: { events: { CONTINUE: types<{}>() } } }).createMachine({
  id: 'release',
  initial: 'ready',
  states: { ready: { on: { CONTINUE: { target: 'done' } } }, done: { type: 'final' } },
});
const runner = await DurableRunner.open(openMemoryBackend());
export const result = await runner.start({
  logic,
  onLive(connection) {
    const receipt = connection.send({ type: 'CONTINUE' }, { requestId: 'next-1' });
    void receipt.completion.then(({ status, persisted }) => console.log(status, persisted));
    connection.disconnect();
  },
});
```

The connection exposes native snapshots and control to trusted host code.
Use an [explicit projection](boundaries.md) for application clients.
Keep callbacks short.
A synchronous observer shares the host's event loop.

## Interpret a receipt

| Field | Meaning |
| --- | --- |
| `accepted` | The bounded queue has room for the request or retains its receipt. |
| `checkResult` | The statechart evaluates the event against its current state. Parallel regions can disagree. |
| `persisted` | The writer confirms that it applied the event and saved the resulting checkpoint. |

Use a stable request identity per intention.
Queue admission alone gives no crash guarantee.
A duplicate without a retained receipt cannot confirm application.
Inspect the current projection before choosing another request identity.
A crash between durable admission and checkpoint storage can leave the outcome uncertain.

## Release the observer

Disconnecting a connection leaves queued work and other observers alone.
`cancel()` requests cooperative cancellation of the entire execution.
The writer finishes an admitted event before stopping.
A non-cooperative effect can still complete on an external system after disposal.

`attach` returns `undefined` when this runner has no active owner.
Use `runner.send` to wake a waiting run with an event.
Use `runner.resume` for recovery.
Both operations take the write lock.

## Gotchas

An unnamed statechart produced an invalid checkpoint in the example.
Set an explicit, stable machine `id` before starting a durable execution.
