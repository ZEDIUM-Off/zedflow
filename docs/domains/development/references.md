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
| Dependency | A package in `packages/**/package.json`. pnpm installs it and code loads it. |

A reference pin can lead the dependency pin.
Read reference pins with `git submodule status`.
Read dependency pins with `grep -rn '"xstate"\|"@statelyai/' packages/*/package.json packages/machines/*/package.json`.
Read published channels with `pnpm view xstate dist-tags --json`.

## Upstream references

Read the upstream contract before adapting a capability.
Check the installed version before using an example from the default branch.

| Question | Authority |
| --- | --- |
| Statecharts and actors | [XState v6](https://stately.ai/docs/xstate/v6) |
| Stores | [XState Store](https://stately.ai/docs/xstate-store) |
| Agent configuration, providers and skills | [Pi coding agent](https://github.com/earendil-works/pi/tree/main/packages/coding-agent/docs) |
| Terminal rendering | [Pi TUI](https://github.com/earendil-works/pi/tree/main/packages/tui) |
| Candidate generation and scoring | [SPCL Graph of Thoughts](https://github.com/spcl/graph-of-thoughts) |
| Machine authoring examples | [Stately skills](https://github.com/statelyai/skills) |
| Documentation rendering | [VitePress](https://vitepress.dev/guide/what-is-vitepress) |

## Find an answer

Start with the local XState v6 guide (`references/stately/xstate/docs/`).

1. List guide pages: `grep -H '^description:' references/stately/xstate/docs/*.md`.
2. Search a concept: `grep -rln '<term>' references/stately/xstate/docs/`.
3. Read API tags: `grep -rn '@public\|@experimental' references/stately/xstate/packages/core/src/<file>.ts`.
4. Read release changes: `references/stately/xstate/packages/core/CHANGELOG.md`, newest section first.

| Question | Read |
|---|---|
| Visualize, analyze, or simulate a machine | `docs/serialization.md`, `docs/model-based-testing.md`, `docs/agents.md`, `packages/core/src/graph/` |
| Durable execution and checkpoints | `docs/durable-execution.md`, `docs/persistence.md`, `packages/core/src/durable/index.ts` |
| Inspection events | `docs/inspection.md`, `docs/inspect-actor-systems.md` |
| Public event validation | `docs/internal-events.md`, `docs/typescript.md` |
| Behavioral graph of a machine | `references/stately/graph/docs/from-xstate-machine.md`, `references/stately/graph/src/xstate/` |

The `xstate` paths in this table are relative to `references/stately/xstate/`.

## Keep run data on the host

Zedflow sends no [run](../product/terms/run/TERM.md) data, [machine](../product/terms/machine/TERM.md) definition, or event to any Stately cloud service.

- Read inspection events through the native in-process `inspect` callback of XState.
- Never import `@statelyai/sdk`; its relay sends events to Stately cloud services.
- Use `@statelyai/graph` for offline structural graph extraction only.

`no-restricted-imports` in `vite.config.ts` allows only `@statelyai/graph` under `@statelyai/**`.

## Reuse XState first

Zedflow builds only what XState v6 cannot do alone.
Before adding state-machine code to Zedflow, search `references/stately/xstate/` for a native capability.
Prefer `@public` APIs; `@experimental` APIs (including `xstate/durable`) can change between beta releases.

## Follow XState releases

XState 6 publishes under the npm `beta` dist-tag until its stable release.
Check channels at the start of each mission.

When a new XState 6 release appears:

1. Move the reference to its tag (`git -C references/stately/xstate fetch --tags origin && git -C references/stately/xstate checkout <tag>`).
2. Read its section in `references/stately/xstate/packages/core/CHANGELOG.md`.
3. List changes touching Zedflow code or replacing Zedflow code.
4. Upgrade the dependency in a dedicated mission with full checks and attestations.

Do not upgrade XState without step 4. A changed checkpoint format can break saved runs.
