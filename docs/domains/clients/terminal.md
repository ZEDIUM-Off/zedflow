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
Detach with `/quit` or Ctrl+D in an empty editor.
Detaching releases the terminal and its subscription without sending a cancellation.

## Interact with an agent

The agent extension matches the `agent` [client contract](terms/client-contract/TERM.md) at version `1`.
The terminal uses Pi Coding Agent presentation components with the [Zedflow agent](../agents/client.md).
Other machines keep the inspector and JSON editor.

Type `/` to complete a command.
Enter submits a prompt while idle and steers during a turn.
Use Alt+Enter during a turn to queue a local follow-up for the next completed turn.
Use Alt+Up to edit queued follow-ups.
A connection gap, failed turn or reset pauses pending follow-ups.
Detaching discards unsent local input.

Press Escape to dismiss a menu or interrupt active work.
When you interrupt with Escape, the editor restores unsent follow-ups before your draft.
Ctrl+C clears the editor.
Press Ctrl+C twice quickly to detach.
Use `/reset confirm` to clear the agent history.

Sign in to an OAuth provider with `/login` or `/login openai` in a local `zf tui` session.
The login dialog masks callback input and stores global Zedflow credentials without changing the active model.
After login, newly authenticated models appear immediately in Ctrl+L and `/model`.
Remote `--connect` and `--project` sessions refuse `/login` locally; run `zf auth login <provider> --oauth` on the host.

Open [model selection](../agents/model-selection.md) with Ctrl+L or `/model`.
The picker lists available host models; search by provider, identifier or name.
Cycle available models with Ctrl+P or Shift+Ctrl+P, starting at the first or last when absent.
Use `/thinking` or Shift+Tab for thinking levels.
Selections affect this run, not project defaults.

Press Ctrl+O to expand startup help and CodeCall details.
Use `/workspace` for the revision and recent activity in this terminal.
Use `/inspect` to toggle machine activity and delivery receipts.
Use `/state` or `/usage` for a single reading.

The terminal reconciles streamed text with the latest public reply.
After a gap, it requests a fresh view and marks the interruption.
Reconnect manually if the transport closes.
A new attachment starts from public data, not the previous terminal’s scrollback.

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
    panel: ({ view, close }) => ({
      render: () => [`Total: ${view().data['count']}`],
      handleInput: key => { if (key === 'q') close(); },
      invalidate: () => {},
    }),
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
Open the example with `/panel counter-display`.
Return a `pi-tui` component from `panel` to take keyboard focus until Escape or `close()`.
Read the latest projection through `view()`.
Use `send(event)` for checked commands and `requestRender()` for local changes.
Release resources in `dispose()`.
The terminal retains text styles and strips terminal commands from panel output.
