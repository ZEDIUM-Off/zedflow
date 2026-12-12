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

Use `source` for the snippet or `files` and `entry` for modules exporting `async function main()`.
Code checks every virtual source and supplied declaration before running user code, including unused files.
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
Protect run storage as sensitive data: source, results and tool output can contain private information.

For approved reuse, give a separate agent `createCodeRevisionTool(archive, revision)` and the selected project tools.
Follow the [capitalization instructions](../../../skills/zf-agent/references/capitalization.md) before registering a reusable machine.
