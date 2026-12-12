---
description: Read before writing multi-file codeCall programs or direct modelCall requests.
---

# Runtime contracts

The snippet form supports top-level `await` and `return`:

```ts
const names = await skills.list('zf-agent');
return names;
```

The module form exports its entry function:

```ts
import { modelCall } from 'zf:kit';

export async function main() {
  const result = await modelCall({
    modelRef: 'openai/gpt-4.1-mini',
    request: {
      systemPrompt: 'Return one concise, checkable answer.',
      messages: [{ role: 'user', content: 'What is 2 + 2?', timestamp: Date.now() }],
      tools: [],
      provenance: [],
    },
    maxTokens: 256,
    toolChoice: 'none',
  });
  return { text: result.text, stopReason: result.stopReason, usage: result.usage };
}
```

Choose a configured, authenticated model before executing the example.
Inspect `await api('zf:kit')` for the available [actors](../product/terms/actor/TERM.md) and their public signatures.
Inspect `stopReason` and `errorMessage` before accepting `text`.
Return checkable artifacts, not provider thinking.

Import native actors from `xstate`: `setup`, `createActor`, `toPromise`, and `createAsyncLogic`.
Use global `text` for text output and `fmt.toon` for compact structured formatting.
Use `api(query)` to inspect tool contracts; its query shape follows the host's discovery API.

## SDK and workspace data

Read `await api('zf:sdk')` to list installed bindings.
Query a full member path before using a new method, then import the named binding from `zf:sdk`.
For Octokit, use `per_page`, not `perPage`; stringify large integer identifiers before returning them.
The host owns authentication and transport.
Never pass credentials through workspace files or call arguments.

Keep reusable JSON data with `store(key, value)` and read it with `load(key)`.
Only successful executions commit store writes.
Use `parse.csv`, `parse.tsv`, `parse.json` and `parse.toon` to read text.
Use the matching `fmt` methods to serialize the subset needed for the answer.
Await each effect or a group of independent model calls before returning.
