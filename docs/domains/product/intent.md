---
description: Read before you choose product behavior or assign execution responsibilities.
---

# Product intent

## Purpose

The operator composes, runs, and inspects durable agentic state machines through Zedflow.
Code uses native XState v6 definitions and explicit model, tool, context, budget, and stop choices.
The operator treats these requirements as intent rather than implementation evidence.

## Responsibility boundaries

| Owner | Product responsibility |
|---|---|
| XState v6 | Code delegates transitions, actor hierarchy, timers, and inspection events to the native runtime. |
| `@zf/ai` | Code delegates provider access and credential handling to the Pi AI facade. |
| `@zf/tools` | Code exposes validated tools with compile-time TypeScript schemas and optional Zod overrides. |
| `@zf/kit` | Code composes individual AI and tool actors, programmable requests, and isolated test fakes. |
| `@zf/durable` | Code persists independent runs, effects, traces, request admission, and hierarchical usage. |
| `@zf/cli` | Code loads, validates, executes, and inspects operator-authored TypeScript. |
| pnpm | The operator installs, updates, and publishes ordinary packages. |

## TypeScript-first composition

The operator writes machines, tools, and `zedflow.config.ts` directly in TypeScript.
Code registers named machines through `defineZedflowConfig({ machines })` and accepts direct machine paths.
The operator uses the read-only CLI for validation and inspection rather than source generation or configuration mutation.
Code permits credential writes through `zf auth` and execution writes under `.zedflow/runs/`.
Code caches derived tool schemas separately from operator-authored configuration.

The operator composes `agentMachine.configure({ tools, autoStop: true, maxTokens, maxCostUsd })` inside larger workflows.
Code invokes or spawns child machines through native XState APIs.
Code persists each child machine as an independent durable run.
Code exposes child progress through native snapshot observation rather than custom parent notifications.
Code exposes self usage and recursive tree usage for inspection.

| Term | Definition |
|---|---|
| Machine | Code defines a native XState statechart with explicit inputs and outputs. |
| Machine package | Code exports machines and optional tools through an ordinary npm package. |
| Run | Code identifies one durable machine execution with its own checkpoint, effects, metadata, and trace. |
| Request | Code assembles system instructions, messages, tool schemas, and options for one model call. |

Code keeps conversation history, turns, compaction, budgets, and stop conditions inside machine definitions.
Code defines no conversation session entity in core storage.

## Programmable context

The operator writes TypeScript that selects, transforms, and orders model inputs.
Code assembles requests inline or through dedicated context-factory machines.
Code keeps request assembly traceable to its inputs.
Coding behavior comes from selected tools rather than a separate agent runtime.

## Local-first execution

Code persists runs locally by default and supports ephemeral execution.
Code sends no run data or machine definitions to Stately cloud services.
The operator uses local graph analysis and in-process inspection.
Read the [architecture guide](../development/architecture.md) for storage, configuration precedence, and the CLI contract.

## Responsibility test

Before adding a capability, the agent applies these questions in order.

1. Does XState, local graph analysis, or Pi already provide it? Reuse that capability.
2. Can a machine carry it? Express it as a machine.
3. Can adjacent TypeScript carry it? Keep it beside the machine.
4. Can pnpm or another host tool carry it? Keep it outside Zedflow.

Code adds shared infrastructure only when every answer is no and multiple machines require it.
