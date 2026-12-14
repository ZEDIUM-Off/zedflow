---
description: Read before designing a machine or kit primitive to align with the Zedflow state-machine mindset.
---

# Zedflow mindset

Use the [product philosophy](philosophy.md) to choose which decisions belong in a [machine](terms/machine/TERM.md).
Use these questions to turn a conversation loop into an explicit execution plan.

## Design a harness

| Question | Design choice |
| --- | --- |
| What happens after a failed check? | Give retries, escalation and cancellation explicit transitions. |
| Which step needs judgment? | Invoke a model, an agent or a person only at that boundary. |
| What must survive a restart? | Keep serializable data in [machine context](terms/machine-context/TERM.md). Bind live services separately. |
| What may the model see? | Assemble each [model request](terms/model-request/TERM.md) from selected inputs. |
| What may the agent do? | Bind only the [tools, SDKs and machines](../agents/capabilities.md) it needs. |
| What may an observer see or change? | Define a [client contract](../clients/terms/client-contract/TERM.md) for the intended audience. |
| What if a call stops midway? | Choose a [recovery policy](../agents/recovery.md) before repeating external effects. |

## Test the boundaries

Start with [scripted model responses](../development/qa-and-testing.md#machine-fakes).
Test a rejected result as well as a successful one.
Interrupt the [run](terms/run/TERM.md) before an external effect and again after the effect starts.
Inspect the [checkpoint and journal](../development/architecture.md#durable-storage-contract) before deciding whether to retry.

## Core design principles

Resolve credentials at the provider boundary with `CredentialBarrier`. Keep them out of prompts, checkpoints and traces.
Keep steering, budgets and compaction policies in the machine.
Keep stateful adapters such as ACP outside `@zf/ai`.
Follow the [responsibility boundaries](intent.md#responsibility-boundaries) when adding shared behavior.
