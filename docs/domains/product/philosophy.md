---
description: Read when deciding what a model, a program or an operator should control.
---

# The harness is a program

A model can propose a patch. A test can reject it. A person can decide whether to try again.
The harness connects those decisions. In Zedflow, you write it as a TypeScript [machine](terms/machine/TERM.md).

## Choose where judgment belongs

Ask a model to interpret a bug report when the next step depends on meaning.
Use code to check a test result, enforce a retry limit or wait for approval.
Keep the rule that determines success separate from the program under review.

An agent is also a machine. You can [invoke it as a child](../development/kit-methodology.md#composable-agent) and decide what happens when it finishes.
If the next step is already known, call the tool directly.

## Share the language, not the authority

An engineer can write a machine in TypeScript. An agent can also write TypeScript and compose actors inside its [workspace](../agents/workspace.md).
Both can consult the [same handbook](../development/handbook.md).
The operator decides which [capabilities](../agents/capabilities.md) the host grants. Reading a skill grants none.

For example, an agent can discover how to query an issue tracker without gaining permission to close an issue.
Choose a restricted client when the task needs read-only access.

## Keep the run independent of the conversation

A [run](terms/run/TERM.md) has its own identity. Closing a terminal need not cancel the work.
A second [client](../clients/boundaries.md) can display a pending decision without seeing the private prompt.

Choose what the machine remembers, what each [model request](terms/model-request/TERM.md) contains and what the client can see separately.

## Keep a useful method

Suppose an agent writes a program that groups failing tests by package.
The incident report helps today. The grouping procedure might help every build.

On request, a separate engineering agent can inspect a selected revision and [extract a reusable machine](../agents/capitalization.md).
Test the procedure on another build before adopting it. A successful run alone says little about the next one.

This also gives us a research question: can a machine improve the way another machine works on unfamiliar tasks?
Compare revisions against independent checks at the same budget before claiming an improvement.

## Keep the core small

Use [Pi and XState](../development/references.md#upstream-references) where they already solve the problem.
Keep retry strategies, approval rules and context selection in the machine that needs them.
Apply the [responsibility test](intent.md#responsibility-test) before extending the runtime.
