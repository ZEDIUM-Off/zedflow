---
description: Read to connect two local applications, launch work or recover an interrupted interaction.
---

# Connect to a host

Choose a [host scope and grants](hosting.md) first.
Use standard input and output for one [ZCP](terms/zcp/TERM.md) peer.
Keep application diagnostics on standard error; direct writes to standard output corrupt protocol frames.
Use a private Unix socket for multiple peers.

## Share the counter

Install the [counter definition](authoring.md).
Start the host in one terminal:

```sh
mkdir -m 700 .zedflow/ipc
zf serve . --machine counter --socket .zedflow/ipc/counter --allow-start --allow-control
```

In another terminal, launch a [run](../product/terms/run/TERM.md) and copy its `runId` into `id`:

```sh
socket=.zedflow/ipc/counter
zf machines info counter --connect "$socket" --json
zf run counter --connect "$socket" --request-id example-1 --json
id='replace-with-run-id'
zf runs send "$id" --connect "$socket" --event '{"type":"ADD","by":2}' --request-id increment-1
zf runs query "$id" matches --input '{"minimum":2}' --limit 1 --connect "$socket"
zf tui --attach "$id" --connect "$socket"
```

Use a new request identifier for each new intention.
For retries, follow the [receipt rules](live-events.md#interpret-a-receipt).
Pass query filters as `--input` and return `nextCursor` unchanged through `--cursor`.
With `--connect`, the CLI never falls back to local configuration, archives or credentials.

## Use a transport adapter

```ts [host]
import { connectUnix } from '@zf/server';
import { resolve } from 'node:path';

const remote = await connectUnix(resolve('.zedflow/ipc/counter'));
try {
  const page = await remote.runs({ projectId: 'project', limit: 10 });
  for (const run of page.items) console.log(run.runId, run.status, run.live);
} finally {
  await remote.close();
}
```

Use `connectStreams(child.stdout, child.stdin)` for a child process that speaks ZCP.
`connectStreams` and `serveStreams` own their streams.
The operator supplies any remote bridge, authentication, process lifetime and restart policy.

## Recover

Reconnect to the owning host to send events during an active effect.
Another process can read checkpoints but cannot take the active writer's lock.
The host can wake a waiting execution when it receives a declared event.
Use `zf run --resume "$id" --connect "$socket"` for recovery with control authority.

A launch can fail after admission but before the first checkpoint.
The host refuses to recreate an execution from that admission alone.
Inspect storage and external effects before deciding whether to start a new run.
