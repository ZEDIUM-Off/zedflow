---
name: zf-codecall
description: Execute Zedflow codeCall snippets or multi-file TypeScript programs with tools, model calls, and progressive skill resources.
---

# Programmable calls

Use `{name, source}` for a new numbered script with top-level `await` and `return`.
Omit `name` for a quick snippet.
Use `{files: {'main.ts': source}, entry: 'main.ts'}` for modules exporting `async function main()`.
Use `{action: 'api', query: 'tools'}` to discover tools even when the program fails validation.
Use `list`, `read` and `inspect` to locate errors at one-based line and column coordinates.
Submit `edits: [{file, before, after}]` with `action: 'check'` before running the repaired workspace.
Choose a unique `before` string for each edit.
Use `lint` and `format` before handing off reusable code.
Check uncertain effects before retrying: each new run request can repeat them.

Read [workspace operations](references/workspace.md) when resuming, sharing modules, testing or restoring an earlier script.
Read [runtime contracts](references/runtime.md) before composing model calls or multi-file programs.

Discover callable APIs through `api(query)` before using unfamiliar tools.
Call the discovered functions through `tools`.
Return bounded outputs rather than complete tool transcripts.
Keep tool failures visible in the returned result.

Load instructions with `await skills.read(name)`.
Load resources with `await skills.read(name, relativePath)`.
Read only configured skills; filesystem paths do not grant access through these helpers.
