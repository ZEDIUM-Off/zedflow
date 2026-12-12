---
description: Read before you author tools, bind kit actors, or compose agent machines.
---

# Kit methodology

Code uses `@zf/kit` beside native XState machines rather than replacing statechart semantics.
The operator chooses individual actors, tool arrays, request builders, and child machines.

## Machine authoring

The operator exports native TypeScript machines directly or through ordinary npm packages.
Code optionally declares package metadata and configuration contracts through `defineMachinePackage`.
The operator manages package dependencies with pnpm.
Read the [architecture guide](architecture.md) for machine registration and configuration precedence.

## Individual actor placeholders

| Placeholder | Contract |
|---|---|
| `modelCall` | Code performs one model call without forcing tool execution. |
| `classifyCall` | Code returns a schema-validated classification. |
| `imageCall` | Code performs an image-capable model call. |
| `codeCall` | Code checks and executes a virtual TypeScript workspace with configured capabilities. |
| `toolCall` | Code executes one validated tool invocation with durable memo and output forwarding. |

The operator imports only required placeholders into `setup({ actors })`.
Code tags placeholders so `bindKitActors(machine, actors)` recognizes them independently of registration names.
Code binds placeholders recursively through registered child machines.
Code preserves custom actors and leaves the original machine unchanged.
Code rejects unbound service calls.
Code can execute a standalone `codeCall` with only its locally configured capabilities.

```ts
import { bindKitActors, createKitActors, modelCall, toolCall } from '@zf/kit';
import { setup } from 'xstate';

const machine = setup({ actors: { modelCall, toolCall } }).createMachine({
  initial: 'idle',
  states: { idle: {} },
});
// The operator supplies implementations at the execution boundary.
const runnable = bindKitActors(machine, createKitActors({ modelCaller, toolExecutor }));
```

## Tool contracts

The operator defines tools through `defineTool({ name, description, replay, run })`.
Code extracts input and output JSON Schemas from TypeScript signatures during compilation or loading.
Code caches schemas by content hash under `.zedflow/cache/tool-schemas/`.
Code validates both input and output at runtime.
The operator supplies optional Zod `input` and `output` overrides for unsupported TypeScript types.
The operator supplies `format(output)` when model-visible text differs from structured output.

```ts
import { defineTool } from '@zf/tools';

export const sum = defineTool({
  name: 'sum',
  description: 'Sum values',
  replay: 'safe',
  run: (input: { values: number[] }): { total: number } => ({
    total: input.values.reduce((total, value) => total + value, 0),
  }),
  format: (output) => String(output.total),
});
```

Code executes `ZedflowTool[]` through `DirectToolExecutor({ tools })`.
Code normalizes Pi built-ins from `createReadOnlyTools`, `createCodingTools`, and `createAllTools` to the same contract.
Code exposes Symbol-free JSON Schemas to models.

The operator chooses `safe` only when repeating interrupted execution preserves correctness.
Code blocks interrupted `unsafe` replay and returns partial output for recovery.
Code connects tool policies through `createKitEffectPolicyResolver(tools)`.
Code maps `api.memo()` to durable steps and `api.output()` to tool output events.

## Programmable requests

The operator assembles requests with ordinary TypeScript or dedicated context-factory machines.
Code supports request elements for system instructions, history, tools, and custom sections.
The operator keeps request assembly deterministic and traceable.

## Composable agent

```ts
import { agentMachine } from '@zf/machines/zf-agent';

const researcher = agentMachine.configure({
  tools: [sum],
  autoStop: true,
  maxTokens: 10_000,
  maxCostUsd: 1,
});
```

Code exposes configured tools through `researcher.tools`.
The model sees only `codemode`.
Read the [codeCall guide](code-call.md) for SDKs, skills, TypeScript programs and recovery.
Code keeps executable tools and `buildRequest` hooks outside serializable context.
The operator provides `prompt` through invocation input for immediate execution.
Code uses `autoStop: true` to finish after a reply without tool calls.
Code accumulates model usage and stops when token or cost budgets reach their limits.
Code returns `stopReason: 'error'` and `lastError` when a model call fails with `autoStop: true`.
Code exports `defaultAgentConfig`, `agentConfigSchema`, and `agentPackage` for composition and validation.

The operator observes progress through native `onSnapshot` and completion through `onDone`.
Read the [XState guide](xstate-v6-guide.md) for durable child invocation.
Read the [testing guide](qa-and-testing.md) for `fakeMachine` and isolated real children.
