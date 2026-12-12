---
description: Read before choosing what to expose from an execution.
---

# Choose the right client

| Client | Identifies | Use it to |
| --- | --- | --- |
| `MachineClient` | A [machine](../product/terms/machine/TERM.md) definition | Inspect its metadata, list executions or start one when offered. |
| `RunClient` | One [run](../product/terms/run/TERM.md) | Keep its identity while observing its status and root actor. |
| `ActorClient` | One [actor](../product/terms/actor/TERM.md) | Select current data, receive emissions and send declared events. |

A factory dashboard can open one definition and display many executions.
Keep a separate selection for each child you inspect.
An identity alone grants no event capability.

## Separate the lifetimes

A run can be `waiting` while `run.actor.status.get()` returns `active`.
The statechart can accept another event even after the host releases the execution lock.
Check availability with the host before sending an event to a live execution.
A stored `running` status cannot prove that a process remains reachable.

Disconnect an observer to release its subscriptions.
Use an exposed event to request a business cancellation.
The operator chooses how to keep host processes available.

## Decide what crosses the boundary

Keep [machine context](../product/terms/machine-context/TERM.md) private by default.
Project fields for a particular audience.
Keep a [model request](../product/terms/model-request/TERM.md) separate from the data you render.
For example, show an approved answer without exposing provider messages or a private prompt.

| Need | Source |
| --- | --- |
| Latest value | Read a snapshot or select a field. |
| Bounded result set | Ask for a named page with a limit and optional cursor. |
| Immediate notification | Subscribe to an emission while attached. |
| Ordered fragments | Consume a bounded stream and handle gaps. |
| Technical investigation | Inspect the [durable trace](../development/architecture.md#durable-storage-contract). |
| Complete business history | Have the application retain the records it promises. |

Compaction can remove prior messages from context.
Do not reconstruct an authoritative transcript from a trace: code can redact or truncate it.
