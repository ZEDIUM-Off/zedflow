---
name: zf-agent
description: Use Zedflow's configured agent skills and select task-specific codeCall, XState, or Graph of Thoughts guidance.
---

# Zedflow agent

Read specialized instructions only when their descriptions match the task.
Use `await skills.read(name)` inside codeCall to load a configured skill.
Use `await skills.list(name)` to discover its relative resources.
A named skill must appear in the configured catalog before you read it.

For programmable tool orchestration, select `zf-codecall` when configured.
For native state-machine work, select `zf-xstate` when configured.
For bounded multi-model candidate synthesis, select `zf-graph-of-thoughts` when configured.

Read [capitalization guidance](references/capitalization.md) only in a separate engineering run that extracts a reusable machine.
Keep this resource unloaded during unrelated tool execution.
