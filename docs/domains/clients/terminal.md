---
description: Read when you operate an agent from a terminal or add an application-specific renderer.
---

# Use the terminal client

Run `zf tui` in a project to start the built-in agent.
Use `zf tui counter` for another [machine](../product/terms/machine/TERM.md).
Use `zf tui --attach <runId>` to observe a [run](../product/terms/run/TERM.md).
Add `--connect <socket>` to attach through [ZCP](terms/zcp/TERM.md).

Read `/help` for interface commands.
Shift+Enter or Ctrl+J inserts a newline.
Up and Down browse input history.
Scroll with wheel, trackpad, Page Up/Down or Ctrl+Home/End.
Drag to select; press Ctrl+X to copy.
Use terminal-specific selection override (Shift+drag in many terminals) for native copy.
Detach with `/quit` or empty-editor Ctrl+D without cancelling the run.

## Interact with an agent

The agent extension matches the `agent` [client contract](terms/client-contract/TERM.md) v1.
The terminal renders the [Zedflow agent](../agents/client.md) with Pi presentation components.
Other machines keep the inspector and JSON editor.

Type `/` to complete a command.
Enter submits a prompt while idle and steers during a turn.
Alt+Enter queues a local follow-up during a turn.
Alt+Up edits queued follow-ups.
A connection gap, failed turn or reset pauses pending follow-ups.
Detaching discards unsent local input.

Press Escape to dismiss a menu or interrupt active work.
Interrupting restores unsent follow-ups before your draft.
Ctrl+C clears the editor; press twice to detach.
`/reset confirm` clears agent history.

Run `/login` or `/login openai` locally to sign in; press Ctrl+X to copy the URL.
The dialog masks callbacks and stores global credentials without changing the active model.
`--connect` and `--project` sessions refuse `/login`; run `zf auth login <provider> --oauth` on the host.

Open [model selection](../agents/model-selection.md) with Ctrl+L or `/model`.
Search available host models by provider, identifier or name.
Cycle available models with Ctrl+P or Shift+Ctrl+P, starting at the first or last when absent.
Use `/thinking` or Shift+Tab for thinking levels.
Selections affect this run, not project defaults.

Ctrl+O expands startup help and CodeCall details.
`/workspace` shows the revision and recent terminal activity.
`/inspect` toggles machine activity and delivery receipts.
`/state` and `/usage` print a single reading.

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
