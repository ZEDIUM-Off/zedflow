---
description: Read before designing a machine or kit primitive to align with the Zedflow state-machine mindset.
---

# Zedflow mindset

Zedflow replaces implicit prompt loops and hidden harness state with explicit XState v6 state [machines](terms/machine/TERM.md).

## Classic harness vs Zedflow

| Dimension | Classic agent harness | Zedflow mindset |
|---|---|---|
| Control flow | Implicit `while` loop with ad-hoc flags and callbacks. | Explicit XState v6 states, guards, events, and hierarchical transitions. |
| Persistence | Custom session JSON or opaque thread database. | Durable-by-default `xstate/durable` checkpoints and effect journals managed by `@zf/durable`. |
| Runtime ownership | Proprietary agent loop framework. | XState v6 executes the machine; `@zf/kit` supplies AI actors and conventions. |
| Context assembly | Fixed chat transcript array with hidden truncation rules. | Free TypeScript request builders and composable context-factory machines. |
| Capabilities | Hardcoded coding agent with plugin hooks. | Standard machine packages (`package.json`) composing explicit tools from `@zf/tools`. |
| Configuration | Scattered environment variables and ad-hoc defaults. | Code validates TypeScript configuration with provenance through the [configuration cascade](../development/architecture.md#configuration). |
| Observability | Unstructured console logs or external telemetry relays. | Local in-process XState `inspect()` events written to JSONL traces on disk. |
| Extensibility | Proprietary extension registry and lifecycle hooks. | The operator manages ordinary pnpm packages and explicitly registers machines. |

## Core design principles

1. Keep control explicit. Put decisions, retries, approvals, and cancellation in machine states and transitions.
2. Keep services out of context. Store serializable state in XState `context` and pass live services through `provide()`.
3. Keep tools explicit. Select coding, read-only, Code Mode, or [TypeScript tools](../development/kit-methodology.md#tool-contracts) per machine and [run](terms/run/TERM.md).
4. Keep credentials isolated. Resolve secrets at provider boundaries via `CredentialBarrier`, never inside persisted checkpoints or traces.
5. Keep policies in machines. Zedflow provides mechanisms; each machine chooses turns, steering, budgets, and compaction.
6. Keep stateful adapters separate. External stateful agent harnesses (such as ACP) stay outside `@zf/ai` in dedicated packages.
