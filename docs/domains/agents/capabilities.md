---
description: Read before choosing the host bindings a program can use.
---

# Choose a capability

| Interface | Contract |
|---|---|
| `tools` or `zf:tools` | Code validates configured Pi and custom tools and returns structured output when available. |
| `zf:sdk` | Code projects host methods. Plain function trees accept JSON arguments and return `unknown` because runtime JavaScript erases TypeScript signatures. |
| `zf:kit` | Code exposes bound `modelCall`, `classifyCall` and `imageCall` actors. |
| `zf:machines` | Code invokes selected host machines with JSON input and output. Bind their dependencies before registration. |
| `xstate`, `zod`, `zf:utils` | Code supplies native XState, validation and JSON, TOON, CSV and TSV helpers. |
| `skills` | Code lists and reads explicitly configured Pi skill resources. Skills grant no additional capabilities. |

Use `sdkOperation` from `@zf/tools` to supply Zod input and output schemas for a host function.
Code generates its declaration and validates both boundaries.
See [bounded project operations](meta-agents.md) for a preconfigured module.

Code derives the Octokit REST surface from installed declarations and checks JSON arguments at the host boundary.
Code keeps authentication, request options and transport on the host.
Use `paginate` or `paginate.iterator` only with `rest.issues.listForRepo` and numbered pages.
Convert `bigint` values to strings before returning JSON.

Use [the graph recipes](graph-of-thoughts.md) when multiple candidates and independent checks improve the answer.
Code runs generated [machines](../product/terms/machine/TERM.md) inside the disposable VM without separate durable checkpoints.
Registered machines cannot recursively register `codeCall` as an [actor](../product/terms/actor/TERM.md).
