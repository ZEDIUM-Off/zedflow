---
name: zf-codecall
description: Execute Zedflow codeCall snippets or multi-file TypeScript programs with tools, model calls, and progressive skill resources.
---

# Programmable calls

Use `{source}` for a snippet with top-level `await` and `return`.
Use `{files: {'main.ts': source}, entry: 'main.ts'}` for modules exporting `async function main()`.
Read [runtime contracts](references/runtime.md) before composing model calls or multi-file programs.

Discover callable APIs through `api(query)` before using unfamiliar tools.
Call the discovered functions through `tools`.
Return bounded outputs rather than complete tool transcripts.
Keep tool failures visible in the returned result.

Load instructions with `await skills.read(name)`.
Load resources with `await skills.read(name, relativePath)`.
Read only configured skills; filesystem paths do not grant access through these helpers.
