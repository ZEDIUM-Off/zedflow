---
description: Read before changing the root workspace, package dependencies, built-in machines or quality rules.
---

# Work on the program

Read [observed.yaml](observed.yaml) for recorded evidence and limits.
Use the [CLI guide](cli-kit.md) to run the program.
Keep the [coordinator experiment](coordinator-prototype.md) as historical lifecycle context.

## Install and verify

Run these commands from the worktree root:

```sh
bash scripts/install.sh
pnpm check
pnpm qualify
```

Use Node.js >=24.16.0 and pnpm >=12.18.0.
Follow the [source release journey](../../../README.md) from a fresh clone.
Use the bootstrap script's `--update-lockfile` argument only when intentionally changing dependencies.
Keep frozen-lockfile checks, dependency release-age checks and disabled installation scripts.
Keep downloaded dependencies and temporary evidence under `.artifacts/`.
Use Git history to retrieve archived experiments in another checkout.

The root package is private and versioned `0.0.0`; leave distribution to the operator.
The SQLite v2 store has no migration path; use isolated fresh directories for release verification.
Do not initialize reference submodules for the scripted journey.

## Keep dependencies directed

| Package | Owns | Depends on |
|---|---|---|
| `@zf/core` | Data contracts: runs, observations, activities, `RunClient`, `RunStore`, the engine seam, manifests and bindings. | Pi AI |
| `@zf/config` | Settings files, the layers of the settings of a machine and their provenance. | `@zf/core` |
| `@zf/storage` | The credential store, the file-backed model catalog and `SqliteRunStore`. | `@zf/core`, Pi AI |
| `@zf/xstate` | Everything bound to the XState version: the durable driver, checkpoints and inspection frames. | `@zf/core`, `xstate` |
| `@zf/run` | `RunHost` (one run: event gate, journal, commits), `LocalRunClient`, the run process, its socket protocol and `RunProcesses`, the client of every run. The entry `@zf/run/client` exports the client alone. | `@zf/core` |
| `@zf/harness` | Model, tool, context and sub-run primitives for machine authors, with the entries `/model`, `/tools`, `/request`, `/schema` and `/runs`. | `@zf/core`, Pi AI, `xstate` |
| `@zf/capabilities` | Discovery, module loading and `ProviderRuntime`. | `@zf/core`, Pi AI |
| `@zf/tools` | The adapter of Pi's coding tools, the built-in list, Code Mode and Pi's skill functions. | `@zf/core`, Pi AI, Pi coding agent, Pi Code Mode |
| `@zf/machines` | The built-ins `agent`, `machine-create`, `machine-refine`, shared authoring verification and the packaged authoring skill. | `@zf/harness`, `@zf/tools`; a presentation file imports `@zf/tui`, a development dependency that `zf-tui` supplies at run time; a machine file never does |
| `@zf/tui` | The terminal interface: shell, presentations, views and graph, and the program `zf-tui`, a client of the runs. | `@zf/core`, Pi TUI, `@statelyai/sdk`; the program adds `@zf/run/client`, `@zf/storage` and `@zf/capabilities` |
| `@zf/cli` | Commands, output, and the process entry `zf`, which also hosts each run. | every package above except `@zf/tui` |

Keep the root entrypoint `src/index.ts` as a facade.
The files of `packages/cli/bin/` hold no logic; `@zf/cli` exports their composition.
A test entry composes the same classes with a scripted provider.
Do not make core contracts import their implementations.
Keep `@zf/tools` the only importer of `pi-coding-agent`.

Read [authoring limits](authoring-machines.md#authoring-limits-and-recovery) before approving generated TypeScript.
Run the twelve attestation checks after the release gates:

```sh
for s in core config storage xstate tools harness capabilities machines run tui cli tests; do
  python3 scripts/testing/attest.py "$s" --check
done
```

A stale check runs no tests. The supervisor owns attestation lock updates in a separate commit.

## Use classes for behavior

Give each stateful implementation an explicit constructor and a small public interface.
Inject collaborators through interfaces.
Use composition instead of a shared base-class hierarchy.
Use hard-private fields for internal state and readonly references for stable collaborators.
Use ordinary prototype methods with explicit parameter and return types.
Bind methods when passing callbacks that need their receiver.

Keep records, events and options as interfaces or data types.
Keep stateless transformations as functions.
Keep XState definitions native rather than wrapping them in application classes.
Do not introduce empty classes, marker interfaces or static-only utility classes.

Use the compiler and lint configuration as the executable policy.
Read the [code limits guide](code-limits.md) before you split code.
Run the negative quality tests after changing that policy.
Keep runtime transpilation separate from static validation of dynamically loaded machines.

## Let a machine compose its capabilities

Resolve project machines before global machines, then built-ins.
Give a machine its directory, its settings, the models and the run launcher. Bind no tool and no skill.
Let a machine build its tools from `@zf/tools` and list its skills with Pi's functions.
Check the settings of a machine against its declared schema before the factory runs.
Treat skill text as data, not executable instructions for the loader.
Let the model read relevant skill bodies through a selected read tool.

## Run a machine through the run API

Every consumer talks to a `RunClient` of `@zf/core`: `create`, `send`, `stop`, `get`, `list`, `read` and `observe`.
`pnpm zf` and every other process use `RunProcesses` of `@zf/run`, which reaches the socket of each run or reads its store.
A test that needs no process uses `LocalRunClient` of `@zf/run` with a store and a loader.
`LocalRunClient` does not redo a stop that a previous client lost before it reached the linked children. `RunProcesses` does: stop the stopped run again.
Read the [run lifecycle guide](run-lifecycle.md) and the [socket protocol](socket-protocol.md).
Send `PROMPT` through `send`. Use `CANCEL` for active work and `RESET` to clear the interaction of `agent`.
Continue failed or cancelled turns with another prompt when history must remain available.

Use the same launch path for user machines.
Read the [authoring guide](authoring-machines.md) to write one.
Keep checkpoints within the supported profile, so that `zf resume` restores them.
Keep models, tools and other live services outside persisted machine context.
Use local TypeScript dependencies, so that each run process loads the current source.
Ordinary local JavaScript and JSON imports are refused in this profile.
Installed native dependencies remain supported; in-place dependency changes require a restart.
Trusted modules, runtime filesystem reads and post-preparation imports are not a complete source closure or sandbox.
A hung trusted loader requires caller-owned cancellation to release preparation.
Cancellation cannot undo late module side effects.

## Test the program

| Command | Runs |
|---|---|
| `pnpm check` | Lint and format, `tsc --noEmit`, then every unit, package test and repository test. |
| `pnpm exec vp test run <paths>` | The named test files. Run it before the full check. |
| `pnpm qualify` | The qualification suites: lifecycle and idle exit of twenty run processes, faults and resume. |
| `pnpm exec vp test run packages/cli/tests/terminal/processes.test.ts` | Every mode of `packages/cli/tests/support/cli-pty.py` (`login`, `cancel`) with isolated directories. The interface stories cover the terminal restoration of `zf-tui`. |
| `pnpm exec vp test run tests/tui/stories` | The terminal-interface stories, with each PTY scenario of `tests/tui/stories/pty-*.test.ts` at 80x24 and 140x40. |

Run one mode of the pseudo-terminal script by hand.
Pass five arguments, an isolated project and an isolated global directory:

```sh
P=.artifacts/pty-project; G=.artifacts/pty-global
mkdir -p "$P" "$G" && chmod 700 "$G"
python3 -I packages/cli/tests/support/cli-pty.py "$(command -v node)" packages/cli/bin/zf.ts "$P" "$G" login
```

The script prints one JSON object whose fields include `code`, `sent` and `restored`. The `login` mode writes a synthetic key to `$G/auth.json`.

A unit sits beside its module as `packages/<package>/src/**/<name>.unit.test.ts`.
A package test sits in `packages/<package>/tests/<feature>/` and imports only its package and declared dependencies.
A repository test sits in `tests/<feature>/workflows/` or `tests/<feature>/stories/`, with its support in `tests/support/<feature>/`.
Tests never call a real provider.
A test that starts a run process needs a Unix socket path of at most 100 bytes; the primary socket form uses a global directory under the system temporary directory.
