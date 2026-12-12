---
description: Read to open a project in TypeScript or expose selected runs to other clients.
---

# Host a project

Choose a trusted directory containing `.zedflow/`.
The host loads executable TypeScript configuration.
Use distinct storage directories for independent projects.
Control access to the operating system account and its credentials.

## Use one process

Use `openProject` from `@zf/cli` for a trusted Node application.
The returned `ZedflowClient` offers launch and control directly.
Pass `definitions` keyed by registered [machine](../product/terms/machine/TERM.md) identifier to override [client contracts](terms/client-contract/TERM.md).

```ts [host]
import { openProject, exposedHost } from '@zf/cli';
import { connectRun, projectClient } from '@zf/client';

const host = await openProject({ cwd: '.', structure: true });
const project = await projectClient(host, { projectId: 'project' });
const launch = project.machines['counter']?.start;
if (!launch) throw Error('Register the counter first');
const { projectId, runId } = await launch({ requestId: crypto.randomUUID() });
const target = { projectId, runId };
const reader = await connectRun(exposedHost(host, {}), target);
const stop = reader.view.select(view => view.data['count']).subscribe(console.log);
try {
  const result = await host.send?.({ ...target, requestId: crypto.randomUUID(),
    event: { type: 'ADD', by: 2 } });
  console.log(result, reader.view.get().data);
} finally {
  stop();
  reader.disconnect();
}
```

Use the [counter definition](authoring.md) for this example.
Keep the host in your application and reuse it across views.
Bind any renderer to [reactive values](reactivity.md).
A browser can use `@zf/client` with an application-supplied transport.
The Node socket adapter does not provide a browser endpoint.

## Choose a scope

| Command | Scope |
| --- | --- |
| `zf serve .` | The current project, identified as `project`. |
| `zf serve ./demo --machine counter` | The registered counter and its executions in that directory. |
| `zf run counter --zcp` | One [run](../product/terms/run/TERM.md) and its descendants. No further launches. |
| `zf serve` or `zf serv` | Only projects registered in the global configuration. |

Register projects in `~/.zedflow/zedflow.config.ts`:

```ts [host]
export default { projects: { demo: '../work/demo' } };
```

Resolve relative registrations from the global configuration directory.
Use `zf projects list` for identifiers and `--project demo` to select one.
The host opens a project on first access.

## Grant access

Served endpoints default to reads, subscriptions and declared queries.
Use `--allow-start` for launches and `--allow-control` for checks, events and recovery.
Treat either grant as permission to trigger real work with host capabilities.
Without a definition, the host accepts only empty launch input and exposes no events.
Children remain read-only, even when their machine has a contract.
Observe their snapshots separately; their emissions do not flow through the parent.

Use `--structure` only when peers can see identifiers, tags, statechart topology, usage and activity names.
`structure.selfUsage` counts this execution only when it supplies compatible usage data.
Check `graph.truncated` before interpreting missing edges.
The graph describes static transitions, not every dynamic decision.

## Gotchas

`No .zedflow directory found` means the exact directory lacks a project marker.
Choose the correct root explicitly.
The host neither creates the marker nor searches parent directories.

Continue with [client commands and transports](operations.md).
