---
description: Read before inspecting revisions, retrying an interrupted operation or recovering an archived program.
---

# Recover a program

## Manage a workspace

Follow the [workspace operations](../agents/workspace.md) for request examples, test contracts and recovery steps.
The agent controls algorithms and imports.
Code owns script numbers, directory roles, revisions and read-only metadata.
Code mounts flat helper names under `lib/` for older callers.
Code accepts legacy entry imports like `./helper` alongside `../lib/helper`.

| Identifier | Meaning |
|---|---|
| Script path | Code allocates a new path for each submitted snippet or entry module. |
| Version | Code increments the active script version after a correction, shared code change or restoration. |
| Step | Code records an operation with its source snapshot, trace, diagnostics and bounded output. Repeated executions create distinct steps. |
| Revision | Code returns an opaque archive cursor to the host. A model selects ancestors by step or script path. |

Code records saved code as `draft` and emits `code.progress` events for `checking` and `running`.
Checks produce `ready` or `invalid`.
Execution produces `completed`, `failed` or `interrupted` when the [actor](../product/terms/actor/TERM.md) returns a result.
Code tracks test results separately from script status.
Code allows an oversized legacy store to shrink without requiring a reset.
Code deduplicates compressed contents across snapshots and keeps historical scripts outside the active limits.

## Recover and inspect

For durable embedding, supply `code: { archive: new CodeArchive(directory) }` to `createKitActors` on every start and resume.
The CLI selects the [run archive](../development/architecture.md#durable-storage-contract) automatically for durable [runs](../product/terms/run/TERM.md).
Without persistent storage, the default archive follows the XState system lifetime.

Code verifies the program, environment, VM and individual call identities before replay.
Code reuses committed results and errors, and retries interrupted safe effects.
The host must keep implementation behavior and credential scopes compatible across restarts.
Code cannot fingerprint arbitrary callback bodies or remote state.
Code blocks retries of uncertain SDK calls, registered [machines](../product/terms/machine/TERM.md) and unsafe tools.
Await all effects before returning.

Independent kit calls can run concurrently; code delivers results in issue order, including for `Promise.race`.
Code reserves model calls before dispatch and accumulates reported usage on delivery.
Parallel requests can exceed a token or cost limit before the provider reports usage.
Retrying an interrupted [model request](../product/terms/model-request/TERM.md) can incur another charge without a usage record for the lost attempt.

Inspect an agent with `pnpm zf runs code <runId> --json`.
For a nested agent, use its child run identifier.
Follow `trace.parent` through `CodeArchive.read()` to inspect earlier revisions.
Code treats the last unnumbered workspace as step one when opening an older archive.
The host retains access to earlier raw revisions through the original parent links.
Protect run storage as sensitive data: source, results and tool output can contain private information.

For approved reuse, give a separate agent `createCodeRevisionTool(archive, revision)` and the selected project tools.
Follow the [capitalization instructions](capitalization.md) before registering a reusable machine.
