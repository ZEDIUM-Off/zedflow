---
description: Read to understand Zedflow v2 product requirements and execution boundaries before choosing an implementation.
---

# Product intent

## Purpose

Zedflow is an agentic kit and management harness built around XState v6.
The operator composes, runs, inspects, and evolves durable state machines with explicit control over models, tools, and context.
These requirements describe product intent, not evidence of implemented capabilities.

## Core boundaries

XState v6 is the runtime and canonical definition format for every machine.
`@zf/kit` is the Zedflow agentic methodology and actor kit; it does not replace XState.

| Layer | Owner | Responsibility |
|---|---|---|
| Runtime | XState v6 (`xstate`, `xstate/durable`) | Transitions, actor hierarchy, in-memory checkpoints, timers, and inspection events. |
| Structural graph | `@statelyai/graph` | Local graph extraction, paths, and structural analysis without network calls. |
| Models and auth | `@zf/ai` over `@earendil-works/pi-ai` | Provider catalog, streaming calls, credential files, and `CredentialBarrier`. |
| Tools | `@zf/tools` over Pi tools and Code Mode | Coding tools, read-only tools, Code Mode host, and Zod tool contracts. |
| Agentic kit | `@zf/kit` | Machine package contract, atomic AI/tool actors, composable turn actor, programmable request assembly, and test fakes. |
| Durability | `@zf/durable` | Durable-by-default execution over `xstate/durable`, effect sandwich, replay journal (`safe`/`unsafe`), `requestId` deduplication, backends, JSONL traces, and run index. |
| Harness CLI | `@zf/cli` (`zf`) | Discovery, configuration resolution, execution, validation, graphing, and pnpm packaging. |

Zedflow defines no `session` concept in core storage or runtime.
Conversation state, turns, budgets, and compaction belong inside machine definitions such as `agent`.

## Composition and machines

The operator writes native XState v6 machines as TypeScript packages with a `package.json`.
A machine can spawn child machines, invoke AI and tool actors, and export machine-scoped tools.
The built-in `agent` machine provides the reference agentic loop; coding capabilities come from selected tools, not the machine name.

| Term | Definition |
|---|---|
| Machine package | A versioned npm/pnpm directory carrying a `package.json`, `machine.zf.json`, machine source, and optional tools. |
| Run | One durable execution of a machine identified by a run ID and stored checkpoints. |
| Checkpoint | A serializable `xstate/durable` snapshot persisted atomically after deterministic transitions. |
| Request | The assembled system prompt, messages, tools, and options sent to one model call. |

## Programmable model context

The operator writes TypeScript code that selects, transforms, and orders inputs for each model request.
Request assembly stays free and programmable rather than locked to a rigid prompt template.
Machine authors can build requests inline or delegate request construction to dedicated context-factory machines.
The operator inspects every prepared request and traces each part to its source.

## Local-first durability and privacy

Zedflow runs durable by default on `xstate/durable` with atomic filesystem checkpoints and optional ephemeral memory mode.
Zedflow sends no run data, checkpoint, or machine definition to Stately cloud services.
`@statelyai/sdk` stays banned across the entire repository.
Code uses local `@statelyai/graph` and in-process XState `inspect()` callbacks only.

## Responsibility test

Before code adds a capability to Zedflow, the agent asks four questions in order.

1. Does XState v6, `@statelyai/graph`, or Pi AI provide it? Use it unchanged.
2. Can a machine carry it? Ship it as a machine.
3. Can TypeScript code beside a machine carry it? Leave it to the machine author.
4. Can pnpm or another host tool carry it? Leave it outside Zedflow.

Zedflow owns a capability only when each answer is no and multiple machines need it.
