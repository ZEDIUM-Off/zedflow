---
description: Read before designing `@zf/kit` primitives or authoring a Zedflow machine package.
---

# Kit methodology

`@zf/kit` carries the Zedflow methodology around XState v6.
XState executes statecharts; `@zf/kit` defines how agentic machines package contracts, invoke AI/tools, assemble requests, and run deterministic tests.

## Machine package anatomy

Every Zedflow machine is a standard pnpm/npm package with its own `package.json`:

```text
<machine-dir>/
  package.json          # Package metadata, exports, and npm/workspace dependencies
  machine.zf.json       # Zedflow manifest: id, entry, settings schema ref, exported tools
  src/
    machine.ts          # Native XState v6 setup().createMachine(...) definition
    index.ts            # Re-exports only (zf/index-exports-only)
  tools/                # Optional machine-scoped Zod tools exported to other machines
  tests/                # Package business tests using @zf/kit fakes
```

Run `zf machines init <name>` to scaffold this layout with a ready `package.json` and native XState v6 starter machine.

## Core `@zf/kit` primitives

| Primitive | Purpose |
|---|---|
| `defineMachinePackage` | Declares a machine package contract (id, version, tags, XState v6 factory) without wrapping XState semantics. |
| `modelCall` | XState v6 async actor executing one atomic streaming or non-streaming call through `@zf/ai` with abort propagation (never forces tool execution). |
| `classifyCall` | XState v6 async actor returning a Zod-validated structured classification result. |
| `imageCall` | XState v6 async actor for image-capable model calls through `@zf/ai`. |
| `toolCall` | XState v6 async actor executing one validated tool invocation from `@zf/tools`, bridging `api.memo()` to `enq.step()` and `api.output()` to `tool.output` events. |
| `createAgentTurnLogic` | Composable XState v6 turn actor (`callingModel` -> `executingTools` -> `done \| failed \| cancelled`) for workflows that explicitly invoke a full turn with step-by-step durability. |
| `createKitEffectPolicyResolver` | Connects `@zf/tools` replay policies (`'safe'` vs `'unsafe'`) and structured `interrupted`/`restart_limit` outcomes to `@zf/durable`. |
| Request assembly | Composable TypeScript builders over `@earendil-works/pi-agent-core` primitives; supports custom context-factory machines. |
| Inspection enrichment | Attaches machine id, run id, and request/tool metadata to native XState `inspect()` frames without mutating XState internals. |
| Test fakes | Deterministic scripted `modelCall`, `classifyCall`, `imageCall`, and `toolCall` providers for zero-network unit and business tests. |

## Free and programmable context

Zedflow never forces a single prompt template or hidden transcript loop.
A machine author writes ordinary TypeScript functions or dedicated context-factory machines to assemble each `Request` (`system`, `messages`, `tools`, `options`).
Keep request assembly deterministic and traceable so every `modelCall` records its exact inputs.

## Reference built-in machine

- `@zf/machines/zf-agent` (`packages/machines/zf-agent`, CLI id `agent`): unified hierarchical XState v6 Pi-style agent loop (`idle`, `turn: { callingModel, executingTools }`, `compacting`, `stopped`) supporting dynamic `SET_MODEL`, `SET_THINKING`, `SET_TOOLS`, `PROMPT`, `STEER`, `CANCEL`, and `RESET`.

Coding behavior comes from the tools supplied to `agent` (for example `createCodingTools` or `createReadOnlyTools` from `@zf/tools`), not from a separate `coding-agent` machine.
