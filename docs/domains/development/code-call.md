---
description: Read before configuring a programmable agent, recovering a codeCall run, or extracting a reusable machine.
---

# Programmable agents

The operator configures capabilities on the host.
The agent sees one model tool, `codemode`, even with a custom request builder.
Code passes its arguments to the independent `codeCall` [actor](../product/terms/actor/TERM.md).
Use `toolCall` directly in classical [machines](../product/terms/machine/TERM.md) when the next tool invocation is already known.

## Configure a machine

Install SDKs with pnpm in the project that runs the machine.
Create authenticated clients on the host and pass instances directly.
This example assumes the project provides `octokit`, configured skills and credentials.

```ts
import { Octokit } from 'octokit';
import { loadSkills } from '@zf/kit';
import { agentMachine } from '@zf/machines/agent';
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

## Next steps

- Select [capabilities](../agents/capabilities.md) before granting host access.
- Inspect [workspace identity](../agents/recovery.md) before a retry.
- Follow [workspace operations](../agents/workspace.md) to test and restore a program.
