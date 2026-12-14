---
description: Read when you need local instructions, configure an agent or publish the documentation site.
---

# Read the installed documentation

Use `zf docs` to read the [index](../../index.md) for your installation.
Read the matching domain before choosing a guide.
Use `zf docs domains/product/terms/run/TERM.md` to read one definition.
Use `zf docs --open` to browse the local documentation site in a browser.
Use `zf docs domains/clients/hosting.md --open` to open a specific page.
Code serves the installed site on `127.0.0.1` in the foreground until Ctrl+C.

## Coding agents

Run `zf docs path --json` outside the project to locate `docs` and `skills`.
Give the agent the absolute path to `docs/index.md` and the installed skill directory.
Resolve Markdown links relative to the page that contains them.
Keep the pages on disk until a task needs them.

## Agents in a machine

Select the shipped skills explicitly when configuring a [machine](../product/terms/machine/TERM.md):

```ts [host]
import { loadZedflowSkills } from '@zf/kit';
import { agentMachine } from '@zf/machines/agent';

const author = agentMachine.configure({ skills: loadZedflowSkills() });
```

Code supplies skill descriptions and a reading instruction to the model.
Inside `codemode`, read a skill with `await skills.read('zf-codecall')`.
Pass its documentation link to `await docs.read('../../docs/domains/agents/runtime.md')`.
Follow a relative link with `await docs.read(link, sourcePage)`.
Code reads a bounded Markdown page from the installation.
Use `skills.read` for recipe files inside a skill directory.

## Contributors

Edit the owning page in `docs/`.
Link each new term at first use.
Give each skill a task description and conditional links to those pages.
Keep executable recipes beside their skill.

Run `pnpm docs:check` to validate navigation and skill links.
Run `pnpm docs:dev` to preview edits.
Run `pnpm docs:build` to build the searchable site.
Run `pnpm pack:cli` to build the site and package the CLI archive.
Run `pnpm docs:verify` to test a local installation offline from a separate working directory.
