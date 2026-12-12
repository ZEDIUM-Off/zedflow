---
name: zf-xstate
description: Author native XState v6 workflows inside Zedflow codeCall, including async actor invocation and explicit completion outputs.
---

# Native XState v6

Use the pinned v6 API rather than v5 action helpers.
Declare actors with `setup({actors: {...}})`.
Declare typed context through `schemas: {context: types<Context>()}` when needed.
Use `createAsyncLogic({run: async ({input}) => ...})` for asynchronous work.
Read invoked results through `onDone: ({output}) => ({target, context})`.
Return final output through `output: ({context}) => ...` on a final state.
Await `toPromise(createActor(machine).start())` to observe completion or failure.

Keep model choice explicit in each step's input.
Bound branches, calls, and output tokens before execution.
Propagate invocation failures instead of substituting successful-looking output.

Read `zf-graph-of-thoughts` when configured for a prewritten multi-model workflow.
Its recipe demonstrates generation, scoring, aggregation, refinement, and deterministic verification.
