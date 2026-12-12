---
description: Read before configuring a programmable agent, recovering a codeCall run, or extracting a reusable machine.
---

# Programmable agents

The operator configures capabilities on the host.
The agent sees one model tool, `codemode`, even with a custom request builder.
Code passes its arguments to the independent `codeCall` actor.
Use `toolCall` directly in classical machines when the next tool invocation is already known.

## Configure a machine

Install SDKs with pnpm in the project that runs the machine.
Create authenticated clients on the host and pass instances directly.
This example assumes the project provides `octokit`, a `skills/` directory and the required credentials.

```ts
import { Octokit } from 'octokit';
import { loadSkills } from '@zf/kit';
import { agentMachine } from '@zf/machines/zf-agent';
import { createReadOnlyTools } from '@zf/tools';

const github = new Octokit({ auth: process.env['GITHUB_TOKEN'] });
export const researcher = agentMachine.configure({
  modules: { github },
  tools: createReadOnlyTools(process.cwd()),
  skills: loadSkills(['skills']),
  maxTurns: 12,
  maxTokens: 30_000,
  autoStop: true,
});
```

Code binds the machine through the [kit services](kit-methodology.md#individual-actor-placeholders).
For direct invocation, register `codeCall.configure(options)` in XState `setup({ actors })`.
Pass `{ name: 'codemode', toolCallId, arguments }` and retain the returned `revision` for subsequent inputs.
Keep the revision outside model arguments.

The operator chooses each capability independently.
The read-only Pi tool set limits those tools, **not** the GitHub client.
An authenticated client can change remote data within its credential scope.
Bash can access the host with its process privileges.
Provide restricted clients, tools and machines when the task needs narrower access.

## Discover and correct a program

The agent starts with `{ "action": "api" }` and narrows `query` to a tool, module, SDK path or search phrase.
For example, inspect `github.rest.issues.listForRepo` before sending this snippet:

```ts
import { github } from 'zf:sdk';
const result = await github.rest.issues.listForRepo({ owner: 'octocat', repo: 'Hello-World', per_page: 5 });
return result.data.map(({ id, title }) => ({ id: String(id), title }));
```

Use `source` for the snippet or `files['main.ts']` for an entry module exporting `async function main()`.
Code numbers each new script and keeps `main.ts` as the active alias.
Code checks the active script, all shared sources and supplied declarations before execution, including unused modules.
Code trusts installed declaration internals and blocks arbitrary runtime imports.
Only fixed host dependencies enter the esbuild bundle.
Each successful compilation runs in a fresh Pi QuickJS worker when the action is `run`.

1. Use `list` and `read` to locate the invalid source.
2. Use `inspect` with `file`, `line`, `column` and `kind: 'type'` or `'members'` at one-based source coordinates.
3. Submit `edits: [{ file: 'main.ts', before: 'perPage', after: 'per_page' }]` with `action: 'check'`.
4. Use `lint` for unused declarations and control flow, or `format` to update one file.
5. Run the corrected workspace with `{ "action": "run" }`.

Code applies edits in order and requires one match per edit.
Type errors preserve the edited files without executing effects.
Script failures discard pending `store` writes but cannot undo host effects.
Check external state before submitting a new execution after an uncertain result.
Use `reset: true` to start with empty files and data.

## Manage a workspace

Follow the [workspace skill](../../../skills/zf-codecall/references/workspace.md) for request examples, test contracts and recovery steps.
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
Execution produces `completed`, `failed` or `interrupted` when the actor returns a result.
Code tracks test results separately from script status.
Tests compile the shared code and test files without the active script.
The test VM can use the clock, but code blocks live requests and discards test writes.

Code limits active TypeScript to 64 files and 512 KiB.
Text assets and JSON store entries share a limit of 256 entries and 4 MiB.
Pi also limits individual and cumulative writes inside the VM.
Code allows an oversized legacy store to shrink without requiring a reset.
Code deduplicates compressed contents across snapshots and keeps historical scripts outside the active limits.
A restore replaces code and tests only, preserving current data and artifacts.
Check external effects independently: restoring code does not restore credentials, configuration or remote state.

## Choose a capability

| Interface | Contract |
|---|---|
| `tools` or `zf:tools` | Code validates configured Pi and custom tools and returns structured output when available. |
| `zf:sdk` | Code projects host methods. Plain function trees accept JSON arguments and return `unknown` because runtime JavaScript erases TypeScript signatures. |
| `zf:kit` | Code exposes bound `modelCall`, `classifyCall` and `imageCall` actors. |
| `zf:machines` | Code invokes selected host machines with JSON input and output. Bind their dependencies before registration. |
| `xstate`, `zod`, `zf:utils` | Code supplies native XState, validation and JSON, TOON, CSV and TSV helpers. |
| `skills` | Code lists and reads explicitly configured Pi skill resources. Skills grant no additional capabilities. |

Code derives the Octokit REST surface from installed declarations and checks JSON arguments at the host boundary.
Code keeps authentication, request options and transport on the host.
Use `paginate` or `paginate.iterator` only with `rest.issues.listForRepo` and numbered pages.
Convert `bigint` values to strings before returning JSON.

Use [the graph skill](../../../skills/zf-graph-of-thoughts/SKILL.md) when multiple candidates and independent checks improve the answer.
Code runs generated machines inside the disposable VM without separate durable checkpoints.
Registered machines cannot recursively register `codeCall` as an actor.

## Recover and inspect

For durable embedding, supply `code: { archive: new CodeArchive(directory) }` to `createKitActors` on every start and resume.
The CLI selects the [run archive](architecture.md#durable-storage-contract) automatically for durable runs.
Without persistent storage, the default archive follows the XState system lifetime.

Code verifies the program, environment, VM and individual call identities before replay.
Code reuses committed results and errors, and retries interrupted safe effects.
The host must keep implementation behavior and credential scopes compatible across restarts.
Code cannot fingerprint arbitrary callback bodies or remote state.
Code blocks retries of uncertain SDK calls, registered machines and unsafe tools.
Await all effects before returning.

Independent kit calls can run concurrently; code delivers results in issue order, including for `Promise.race`.
Code reserves model calls before dispatch and accumulates reported usage on delivery.
Parallel requests can exceed a token or cost limit before the provider reports usage.
Retrying an interrupted model request can incur another charge without a usage record for the lost attempt.

Inspect an agent with `pnpm zf runs code <runId> --json`.
For a nested agent, use its child run identifier.
Follow `trace.parent` through `CodeArchive.read()` to inspect earlier revisions.
Code treats the last unnumbered workspace as step one when opening an older archive.
The host retains access to earlier raw revisions through the original parent links.
Protect run storage as sensitive data: source, results and tool output can contain private information.

For approved reuse, give a separate agent `createCodeRevisionTool(archive, revision)` and the selected project tools.
Follow the [capitalization instructions](../../../skills/zf-agent/references/capitalization.md) before registering a reusable machine.
