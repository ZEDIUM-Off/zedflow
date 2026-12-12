---
description: Read when an agent needs to inspect or interact with other executions.
---

# Delegate a bounded interaction

Bind a [client](../clients/boundaries.md) that already limits the accessible projects and operations.
Select the [runs](../product/terms/run/TERM.md) that the program can read.
Grant event names per run only when the agent needs to change another execution.
The receiving machine still validates each payload.
Choose an independently controllable peer, not a child owned by another execution.

```ts [host]
import type { ZedflowClient } from '@zf/client';
import { codeCall, createProjectModule } from '@zf/kit';

export const inspector = (client: ZedflowClient, peer: string) => {
  const zedflow = createProjectModule(client, {
    projectId: 'project',
    runIds: [peer],
    commands: { [peer]: ['REQUEST_REVIEW'] },
  });
  return codeCall.configure({ modules: { zedflow } });
};
```

Omit `commands` for read-only access.
Use `runIds: 'project'` only when the agent can inspect the whole project.
Keep the caller and its waiting ancestors out of the command grants to avoid cycles.

## Inside CodeCall

Import `zedflow` from `zf:sdk`.
Inspect `api('zedflow.runs')` for the bound operations.
Read `zedflow.runs.list({ limit: 10 })` and follow `nextCursor` even after an empty filtered page.
Use `zedflow.runs.read({ runId })` for the current projection.
Use `waitFor({ runId, status: 'done', timeoutMs: 2000 })` on `zedflow.runs` for a short observation.
The host releases the subscription after a match, interruption or timeout.
Use `changes({ runId, after, limit })` only when the definition provides a public `changes` query.

Supply a stable `requestId` to `send({ runId, requestId, event })`.
Inspect `persisted` separately from the result status.
A [duplicate receipt](../clients/live-events.md#interpret-a-receipt) without persistence confirmation requires inspection.
Apply the [recovery rules](recovery.md) before retrying uncertain effects.
