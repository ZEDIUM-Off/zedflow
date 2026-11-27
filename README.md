# Zedflow

Zedflow is an agentic kit and management harness built around **XState v6** (`6.0.0-beta.5`).
XState executes durable state machines; Zedflow provides configuration, AI provider access, tools, actor primitives, durable effect execution (`@zf/durable`), and the `zf` CLI.

Zedflow is a **source-available pre-release** under [PolyForm Noncommercial 1.0.0](LICENSE), for noncommercial use only.
It is **not OSI open source**.
The root package stays `0.0.0` and `private`.

## Current status

This branch (`mission/v2-architecture-reset`) implements the v2 7-package architecture on XState v6 (`6.0.0-beta.5`), `@statelyai/graph` (`2.6.0`), `@earendil-works/pi-*` (`1.5.2`), and Zod (`4.6.7`).
`@zf/durable` pairs `xstate/durable` with Pi Durable-grade crash semantics (effect sandwich, `replay: 'safe' | 'unsafe'`, `api.memo()`, `restartLimit`, and `requestId` deduplication).

## Start from source

Install Node.js >=24.16.0 and pnpm >=12.18.0 first.
From the worktree root, run:

```sh
bash scripts/install.sh
pnpm check
pnpm zf --help
```

Bootstrap downloads dependencies into `.artifacts/` and initializes no reference submodules.

## Documentation

Read [docs/index.md](docs/index.md) before each task:

- [Product intent](docs/domains/product/intent.md) and [Zedflow mindset](docs/domains/product/mindset.md)
- [Architecture](docs/domains/development/architecture.md) (7-package 4-layer DAG, disk scopes, 7-level config cascade)
- [XState v6 guide](docs/domains/development/xstate-v6-guide.md) and [Kit methodology](docs/domains/development/kit-methodology.md)
- [QA and testing](docs/domains/development/qa-and-testing.md) and [Code limits](docs/domains/development/code-limits.md)
