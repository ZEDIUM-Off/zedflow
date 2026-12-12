---
description: Read when you operate an agent from a terminal or add an application-specific renderer.
---

# Use the terminal client

Run `zf tui` in a project to start the built-in agent.
Use `zf tui counter` for another [machine](../product/terms/machine/TERM.md).
Use `zf tui --attach <runId>` to observe an existing [run](../product/terms/run/TERM.md).
Add `--connect <socket>` to attach through [ZCP](terms/zcp/TERM.md).

Read `/help` for the connected interface.
Use Shift+Enter or Ctrl+J for a new line.
Use Up and Down for local input history.
Scroll with Page Up and Page Down.
Detach with Ctrl+C or `/quit`.
Detaching releases the terminal and its subscription without sending a cancellation.

## Interact with an agent

The agent extension matches the `agent` [client contract](terms/client-contract/TERM.md) at version `1`.
Enter submits a prompt while idle and steers during a turn.
Use `/steer text` for explicit steering.
Use `/cancel` to interrupt a turn or `/reset confirm` to clear the agent history.

Open the [model selection](../agents/model-selection.md) with `/model`.
Select the next page to browse a larger catalog.
Type `/model provider/modelId` to submit a specific choice.
Use `/thinking high` to request a thinking level, not to inspect private reasoning.

The terminal reconciles streamed text with the latest public reply.
After a gap, it requests a fresh view and marks the interruption.
Reconnect manually if the transport closes.

## Extend the renderer

Send JSON with `/event {"type":"NEXT"}` or request a named page with `/query name`.
A declared event still requires control authority and machine acceptance.

Supply trusted extensions locally to `@zf/tui`.
The host cannot install components on a peer.

```ts [host]
import { runTui, type TuiExtension } from '@zf/tui';
import type { RunTarget, ZedflowClient } from '@zf/client';

const progress: TuiExtension = {
  id: 'counter-display',
  match: { contract: { id: 'counter', version: 1 }, actor: 'active' },
  create: () => ({
    view: ({ data }) => [{ key: 'total', text: `Total: ${data['count']}` }],
    submit: text => ({ type: 'ADD', by: Number(text) }),
  }),
};

export const display = (host: ZedflowClient, target: RunTarget) =>
  runTui(host, target, { extensions: [progress] });
```

Match `machineId`, a `state` predicate or a projected `tool` identifier for more specific behavior.
The `actor` filter selects a lifecycle status.
Use stable block keys to update existing content and `append` for fragments.
Handle `reset` to separate interrupted streams.
The terminal accepts text and Markdown, not executable markup.
