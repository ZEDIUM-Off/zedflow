---
description: Read before adding a package, changing dependencies, or touching disk layouts and configuration resolution.
---

# Architecture

Zedflow is a 7-package pnpm monorepo organized in a strict 4-layer directed acyclic graph (DAG).
`tests/quality/workflows/dependency-direction.test.ts` enforces every package dependency edge automatically.

## Package layers

| Layer | Package | Path | Role | Direct workspace dependencies |
|---|---|---|---|---|
| 1 (Zero XState) | `@zf/config` | `packages/config` | Zod schemas, explicit errors, scope loading, 7-level resolver with provenance. | none |
| 1 (Zero XState) | `@zf/ai` | `packages/ai` | Thin facade over `@earendil-works/pi-ai`, Pi-style `auth.json` and `models.json`, `CredentialBarrier`. | `@zf/config` |
| 1 (Zero XState) | `@zf/tools` | `packages/tools` | Thin facade over Pi coding tools, `@earendil-works/pi-codemode`, Zod `defineTool`, trace reader. | `@zf/config` |
| 2 (XState v6) | `@zf/kit` | `packages/kit` | Zedflow methodology: machine contract, AI/tool actors, request assembly, scaffolding templates, fakes. | `@zf/config`, `@zf/ai`, `@zf/tools` |
| 2 (XState v6) | `@zf/storage` | `packages/storage` | Durable-by-default `xstate/durable` execution, `src/backends/` (`fs` and `memory`), JSONL sink, run index. | `@zf/config` |
| 3 (CLI) | `@zf/cli` | `packages/cli` | `zf` binary, discovery, TS loader, `@statelyai/graph` analysis, scaffolding, output formatting. | `@zf/config`, `@zf/ai`, `@zf/tools`, `@zf/kit`, `@zf/storage`, `@zf/machines` |
| 4 (Built-ins) | `@zf/machines` | `packages/machines` | Re-exports built-in workspace machine packages (`agent`, `agent-turn`). | `@zf/machine-agent`, `@zf/machine-agent-turn` |

Built-in machines live as real workspace sub-packages under `packages/machines/*` (`@zf/machine-agent`, `@zf/machine-agent-turn`).
`@zf/tools` is the sole importer of `@earendil-works/pi-coding-agent`, through its package root only.
`@statelyai/sdk` is forbidden in every manifest and source file.

## Architectural invariants

- Layer 1 packages never import `xstate`.
- `@zf/storage` names its persistence directory `src/backends/` to avoid confusion with `@xstate/store`.
- `@zf/storage` holds checkpoints, JSONL inspection traces, and a parent/child run index; it defines no `session` entity.
- `@zf/cli` separates discovery (`src/discovery/`) from dynamic TypeScript loading (`src/loader/`); the loader never imports `@zf/ai`.
- The root entrypoint `src/index.ts` stays a thin re-export facade over `@zf/cli`.
- `packages/cli/bin/zf.ts` holds no business logic; it invokes `Command` from `@zf/cli`.

## Disk scopes

Zedflow discovers settings, credentials, models, machines, tools, and runs across three scopes:

| Scope | Location | Contents |
|---|---|---|
| Built-in | `@zf/machines` | Bundled `agent` and `agent-turn` machine packages. |
| Global | `~/.zedflow/` | `settings.zf.json`, `auth.json` (`0600`), `models.json`, `machines/`, `tools/`, `runs/`. |
| Project | `<repo>/.zedflow/` | `settings.zf.json`, `models.json`, `auth.json` (gitignored), `machines/`, `tools/`, `runs/`. |

Discovery resolves project items before global items, then built-ins.

## Configuration resolution cascade

`@zf/config` resolves each setting key through 7 ordered levels (lowest to highest precedence) and records provenance per key:

1. Schema default (never a default model).
2. Built-in machine `machine.zf.json` defaults.
3. Global `~/.zedflow/settings.zf.json` global section.
4. Global `~/.zedflow/settings.zf.json` per-machine section.
5. Project `<repo>/.zedflow/settings.zf.json` global section.
6. Project `<repo>/.zedflow/settings.zf.json` per-machine section.
7. CLI flags (`--config`, `--model`, `--thinking`, `--tools`) and explicit runtime input.

Missing or invalid settings fail fast with explicit Zod paths, provenance, and remediation hints.
