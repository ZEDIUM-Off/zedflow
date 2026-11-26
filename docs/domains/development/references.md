---
description: Read before you use a reference repository, move a reference pin, or build a state-machine capability in Zedflow.
---

# References

`references/` holds read-only Git submodules.
An agent reads them as source and documentation. Code never imports them.

## Reference and dependency

| Term | Definition |
|---|---|
| Reference | A submodule under `references/`, pinned to a commit. Agents read it. |
| Dependency | A package in a `packages/*/package.json`. pnpm installs it and code loads it. |

A reference pin can lead the dependency pin.
Read reference pins with `git submodule status`.
Read dependency pins with `grep -n '"xstate"\|"@statelyai/' packages/*/package.json`.
Read the published channels with `pnpm view xstate dist-tags --json`.

## Repositories

| Path | Pin | Read it for |
|---|---|---|
| `references/pi` | Pi release | The Pi agent loop, the oracle of the `agent` machine. |
| `references/stately/xstate` | Latest XState 6 tag | XState 6 source, guide, changelog and `xstate` CLI. |
| `references/stately/graph` | `main` | `@statelyai/graph` with XState 6 support. No npm release contains this support yet. |
| `references/stately/docs` | `main` | The Stately site: Studio, self-hosting, inspection and release posts. |
| `references/stately/agent` | Release tag | `@statelyai/agent` machines and host patterns. |

`@statelyai/inspect` is legacy and supports XState 5 only. It is not a reference.
The `@statelyai/sdk` dependency has no public source repository. Read its compiled files under `node_modules`.

## Find an answer

Start with the XState guide. Each page has a `description` line.

1. List the guide: `grep -H '^description:' references/stately/xstate/docs/*.md`.
2. Search a concept: `grep -rln '<term>' references/stately/xstate/docs/`.
3. Read the API tag: `grep -rn '@public\|@experimental' references/stately/xstate/packages/core/src/<file>.ts`.
4. Read release changes: `references/stately/xstate/packages/core/CHANGELOG.md`, newest section first.

| Question | Read |
|---|---|
| Visualize, analyze or simulate a machine | `docs/serialization.md`, `docs/model-based-testing.md`, `docs/agents.md`, `packages/core/src/graph/` |
| Run the `xstate` CLI offline | `docs/agents.md`, `packages/core/bin/xstate.js`, `packages/core/bin/agent.js` |
| Durable execution and checkpoints | `docs/durable-execution.md`, `docs/persistence.md` |
| Inspection events | `docs/inspection.md`, `docs/inspect-actor-systems.md` |
| Public event validation | `docs/internal-events.md`, `docs/typescript.md` |
| Behavioral graph of a machine | `references/stately/graph/docs/from-xstate-machine.md`, `references/stately/graph/src/xstate/` |
| Stately Studio and the self-hosted editor | `references/stately/docs/content/docs/studio.mdx`, `self-hosting.mdx` |
| XState 6 stability policy | `references/stately/docs/content/blog/2026-11-05-xstate-v6-beta/`, `references/stately/xstate/docs/faq.md` |

The `xstate` paths in this table are relative to `references/stately/xstate/`.
The guide in the XState repository is the source of the website pages under `stately.ai/docs/xstate/v6/`.

## Keep run data on the host

Zedflow sends no run data, machine definition or event to a Stately service.

- Read inspection events through the native `inspect` callback of XState. It runs in the process.
- Do not import `@statelyai/sdk/inspect`. Its default relay sends events to `wss://sky.stately.ai`.
- Do not use a Stately web viewer. It loads from Stately servers, even with a local relay.

The lint rule `no-restricted-imports` in `vite.config.ts` allows only `@statelyai/sdk/source-coverage`.
That module analyzes source offline and contains no network call.

## Reuse XState first

Zedflow builds only what XState cannot do alone.
Before you add state-machine code to Zedflow, search the XState reference for a native capability.
Prefer `@public` APIs. `@experimental` APIs can still change, including durable execution.
Use the native capability, or record in the mission plan why Zedflow keeps its own code.

## Follow XState releases

XState 6 publishes under the npm `beta` dist-tag until its stable release. Stately announces no date.
Check the channels at the start of each mission.

When a new XState 6 release appears:

1. Move the reference to its tag:
   `git -C references/stately/xstate fetch --tags origin`, then
   `git -C references/stately/xstate checkout <tag>` and `git add references/stately/xstate`.
2. Read its section in `references/stately/xstate/packages/core/CHANGELOG.md`.
3. List the changes that touch Zedflow code or replace Zedflow code.
4. Upgrade the dependency in a separate mission with full checks and attestations.

Do not upgrade the dependency without step 4. A changed snapshot format can break saved runs.
When `@statelyai/graph` publishes XState 6 support, move its reference to that release tag.
