---
description: Read when implementing an external client or testing a connection without the TypeScript SDK.
---

# Connect over the wire

[ZCP](terms/zcp/TERM.md) version `0.2.0` uses a [JSON-RPC 2.0](https://www.jsonrpc.org/specification) profile.
Write one UTF-8 JSON object per line.
Reserve standard output for protocol frames when using standard input and output.
Use a distinct string or nonnegative integer `id` per outstanding request.
Send an object as `params`.
The profile excludes batches and client notifications.

Use the [host commands](operations.md) to choose standard streams or a private Unix socket.

## Negotiate

Send `initialize` once.
Wait for the result before discovery.

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"0.2.0"}}
```

Send the exact ZCP semantic version, without a `v` prefix.
Hosts reject the old `"2"` and `"1"` strings.
Replace `projects/list` and `projectId` with `roots/list` and `rootId`.
Match responses by `id`.
Read `result.protocolVersion` and `result.capabilities`.
Check `start`, `resume`, `check`, `send` and `query` before calling the corresponding optional methods.
A host still checks permissions for each target.

## Discover and operate

Use the identifiers that discovery returns.
Do not send filesystem paths as root or machine identifiers.

| Method | Parameters beyond `rootId` |
| --- | --- |
| `roots/list` | Send `{}` without a root identifier. |
| `machines/list` | None. Inspect each [client contract](terms/client-contract/TERM.md). |
| `runs/list` | `limit`, optional `cursor`, `machineId`, `parentRunId`, `status`. |
| `run/read`, `run/resume` | `runId`. |
| `run/start` | `machineId`, `requestId`, optional `input`. |
| `run/check` | `runId`, `event` with a `type`. |
| `run/send` | The same event fields plus `requestId`. |
| `run/query` | `runId`, `name`, `limit`, optional `args`, `cursor`. |

Read pages through `items` and `nextCursor`.
Follow [event delivery](live-events.md) rules for retries.
An RPC response identifies the operation; a `requestId` identifies the intention across attempts.

## Observe

Choose a unique `subscriptionId` and register its listener **before** sending this request:

```json
{"jsonrpc":"2.0","id":2,"method":"run/subscribe","params":{"rootId":"root","runId":"example","subscriptionId":"panel"}}
```

The host sends `run/update` notifications with `params.subscriptionId`, `params.sequence` and `params.update`.
A `snapshot` update carries `view` and precedes the subscription response.
`activity` and `emitted` updates carry `event`.
With `--structure`, an `activity` update uses `event.rootId` for the root actor’s session identifier, distinct from `RunView.rootId`.
Expect contiguous sequences starting at one for each subscription.
A snapshot version can skip values.

Send `run/unsubscribe` with only `subscriptionId` when closing a panel.
The host closes a connection on malformed updates, notification gaps or output overflow.
Reconnect, initialize again and request a new snapshot.
The protocol does not replay transient fragments.
A disconnected peer cannot stop the writer by withholding reads.

## Handle errors

| Code | Response |
| --- | --- |
| `-32700`, `-32600`, `-32602` | Correct the JSON, request envelope or method arguments. |
| `-32601` | Check the method name and negotiated capabilities. |
| `-32000` | Inspect the host locally. The server withholds internal errors. |
| `-32002` | Initialize the connection first. |
| `-32003` | Request a smaller page or reduce the public projection. |
| `-32004` | Release a subscription or choose a distinct identifier. |
| `-32005` | Back off before submitting more work. Other attached readers remain connected. |

The default frame limit is one MiB before the line terminator.
Request at most 1,000 items per page; a named query can set a lower bound.
Disconnecting cannot free the shared work budget until pending operations settle.
A gap or oversized ongoing update closes the affected connection, including its other subscriptions.
Resubscribe all its readers after reconnecting.
