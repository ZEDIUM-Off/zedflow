---
description: Read to present an agent in a custom application or attach to its public stream.
---

# Render an agent

Match the `agent` [client contract](../clients/terms/client-contract/TERM.md) at version `1`.
Import `agentClientDefinition` from `@zf/machines/agent` for direct use.
The [project host](../clients/hosting.md) binds the definition and the available model catalog.

Start with `{}` for an idle agent or `{ prompt: '…' }` for immediate work.
Read the [run](../product/terms/run/TERM.md) projection before enabling controls.
The available event names describe the public surface, not acceptance in the current state.

| Intent | Event fields |
| --- | --- |
| Begin a turn | `PROMPT` with `text`. |
| Guide work in progress | `STEER` with `text`. |
| Interrupt work | `CANCEL`. |
| Clear history | `RESET`. |
| End execution | `STOP`. |
| Select a primary model | `SET_MODEL` with `model` as `provider/id`. |
| Request a thinking level | `SET_THINKING` with `thinking`. |

Check the event schemas before constructing controls.
Use the `models` query when advertised to page through permitted authenticated chat choices.
Follow [model selection](model-selection.md) for restrictions and changes during a call.
Tool configuration stays with the host.

## Present progress

Read `lastReply`, `turnCount`, `model`, `thinking`, `usage` and optional `revision` from `view.data`.
`thinking` names a setting, not a reasoning transcript.
Treat the reply and public text fragments as potentially sensitive application data.
A model can repeat information from its input.

```ts [host]
import { connectRun, type RunTarget, type ZedflowClient } from '@zf/client';

export const observeAgent = (host: ZedflowClient, target: RunTarget) =>
  connectRun(host, target, update => {
    if (update.type === 'gap') return console.warn('Reconnect');
    if (update.type !== 'emitted') return;
    const event = update.event;
    if (event.type === 'model.delta') console.log(event['text']);
    if (event.type === 'code.progress') console.log(event['entry'], event['phase']);
  });
```

The host forwards text fragments and selected CodeCall progress, not raw tool arguments or model reasoning.
Use `checking` and `running` to distinguish verification from execution.
Use `lastExecution.ordinal` to distinguish consecutive CodeCalls, including repeated calls to the same script.
Read `ok` and `durationMs` from that summary when available.
`pendingCount` counts queued steering messages without revealing their content.
`turnFailed` signals a failure without exposing the exception.
Use `stopReason` when the agent finishes.
Treat these fields as optional for older snapshots and hosts.

Replace provisional text with the confirmed reply when a turn completes.
Do not concatenate interrupted fragments into the next reply.
Keep any complete transcript in an application-owned history.

Use the [terminal](../clients/terminal.md) as a reference client.
