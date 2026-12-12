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
`modelCall` accepts kit `ModelCallInput` and returns kit `ModelCallResult`.
Inspect `stopReason` and `errorMessage` before accepting `text`.
Treat `thinking` as private provider data; return checkable artifacts instead.

Import native actors from `xstate`: `setup`, `createActor`, `toPromise`, and `createAsyncLogic`.
Use global `text` for text output and `fmt.toon` for compact structured formatting.
Use `api(query)` to inspect tool contracts; its query shape follows the host's discovery API.
