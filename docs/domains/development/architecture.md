---
description: Read before you change package boundaries, storage contracts, or configuration precedence.
---

# Architecture

Code follows a four-layer dependency boundary.
The agent checks actual dependency edges with `pnpm test:quality`.

## Layers

| Layer | Packages | Responsibility |
|---|---|---|
| Foundation | `@zf/config`, `@zf/ai`, `@zf/tools` | Code validates configuration, accesses providers, and executes tools without importing XState. |
| Runtime integration | `@zf/kit`, `@zf/durable` | Code binds agentic actors and persists native XState execution. |
| Harness | `@zf/cli` | Code loads TypeScript, resolves configuration, executes runs, and formats observations. |
| Built-in machines | `@zf/machines`, `@zf/zf-agent` | Code exports reusable machine definitions through `@zf/machines/zf-agent`. |

Code keeps provider access outside the TypeScript loader.
Code imports Pi coding tools only through `@zf/tools`.
Code uses local `@statelyai/graph` analysis and never imports `@statelyai/sdk`.
Read the [kit methodology](kit-methodology.md) for actor binding and tool contracts.

## Configuration

The operator exports `defineZedflowConfig(...)` from `zedflow.config.ts`.
Code reads global configuration from `~/.zedflow/zedflow.config.ts` and project configuration from `<repo>/zedflow.config.ts`.
Code evaluates TypeScript configuration as trusted local code.

Code resolves four precedence levels, from lowest to highest:

1. Machine schema defaults.
2. Global configuration.
3. Project configuration.
4. Environment and CLI overrides.

Code applies `machineConfigs[id]` after shared values within each configuration file.
Code applies CLI overrides after environment overrides.
Code records provenance per resolved key and reports validation failures with source information.

The operator registers named machines in `machines`.
Code resolves project registrations before global registrations and built-ins.
The operator also runs direct paths through `zf run ./path/to/machine.ts`.
Code retains credentials in scoped `auth.json` and custom provider models in scoped `models.json`.

## CLI boundary

The operator uses these command groups:

| Group | Contract |
|---|---|
| `run` | Code executes registered, built-in, or direct-path machines and resumes durable runs. |
| `runs` | Code lists trees, inspects runs, and reads traces and archived workspaces. |
| `config` | Code validates, inspects, and reads resolved configuration through `validate`, `inspect`, and `get`. |
| `auth` | Code handles credential login, status, and logout. |
| `models` | Code lists models and checks availability. |
| `machines` | Code lists, describes, validates, graphs, and simulates machines. |

The operator manages packages with pnpm and writes source directly.
Code provides no `zf packages`, `zf tools`, `zf config set`, or `zf machines init` command.
Code writes credentials through `auth.json` with mode `0600`.
Code writes durable execution data under `.zedflow/runs/` and derived tool schemas under `.zedflow/cache/tool-schemas/`.
Code never rewrites operator configuration or machine source.

## Durable storage contract

Code stores each machine run independently beneath the selected runs directory.
Code keeps child machine persistence separate from parent checkpoints.

| Path relative to the runs directory | Contract |
|---|---|
| `<runId>/checkpoint.json` | Code atomically saves the machine checkpoint and hosted-child identities. |
| `<runId>/effects.jsonl` | Code appends effect journal events and repairs incomplete tails during recovery. |
| `<runId>/meta.json` | Code stores run identity, parent linkage, status, and self usage. |
| `<runId>/trace.jsonl` | Code appends bounded, batched inspection frames for that run. |
| `.code/<sha256>` | Code deduplicates compressed sources, stores and revision manifests. Agent checkpoints reference [codeCall revisions](code-call.md#recover-and-inspect). |
| `_requests/<sha256>.json` | Code atomically admits a request through exclusive POSIX `wx` creation. |

Code acquires a per-run execution lease rather than a global index lock.
Code keeps active async actors embedded and replaces hosted machine snapshots with native remote handles.
Read the [XState guide](xstate-v6-guide.md) for restoration constraints.

## Hierarchical observability

Code renders `zf runs list` as a tree by default.
The operator selects `--flat` for independent rows or `--json` for structured output.
Code includes nested `children`, `selfUsage`, `childrenUsage`, and `totalUsage` in `zf runs inspect`.
Code sums descendant self usage recursively without counting child totals twice.

## Clean disk-format break

Code reads only the current TypeScript configuration and durable storage formats.
Code provides no compatibility reader for `settings.zf.json`, `machine.zf.json`, `tool.zf.json`, or `actor.zf.json`.
Code provides no compatibility reader for the former `index.json`, `effects.json`, or `requests.json` storage formats.
Code cannot read existing artifacts in those formats.
The operator archives old run data before starting fresh runs.
The operator rewrites configuration and registrations in `zedflow.config.ts` rather than expecting automatic migration.
