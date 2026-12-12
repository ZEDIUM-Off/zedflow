---
description: Read when resuming an agent run, sharing code between scripts, testing a machine or restoring a program.
---

# Work in one run

Send separate `codemode` requests within one [run](../product/terms/run/TERM.md).
After context loss, start with `{action:'read', file:'.zf/manifest.toon'}`.
Use `{action:'list'}` for JSON.
Check the active entry, recent scripts, test results, file names and stored keys before changing anything.

## Choose what changes

| Intent                       | Request                                                               | Result                                                                  |
| ---------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Start a task                 | `{name:'sample', source:'return 21'}`                                 | Code assigns `scripts/001-sample.ts` in an empty workspace and runs it. |
| Correct the active script    | `{action:'check', edits:[{file:'main.ts', before:'21', after:'42'}]}` | Code creates a new version of the same script and checks it.            |
| Execute again                | `{action:'run'}`                                                      | Code starts a fresh VM and can repeat external effects.                 |
| Keep work without running it | `{action:'save', files:{'data/input.txt':'21'}}`                      | Code saves text without compiling or executing it.                      |
| Inspect a previous script    | `{action:'read', file:'scripts/001-sample.ts'}`                       | Code returns the latest source for this path.                           |
| Inspect one dependency       | `{action:'read', step:2, file:'lib/score.ts'}`                        | Code reads that file from the exact snapshot, if present.               |

Use lowercase slugs for `name`.
Treat `main.ts` as an alias for the active script.
Sending a new `source` or `files['main.ts']` starts another script, even with the same name.
Set `action:'check'` explicitly on repairs because entry edits can run code by default.
Use a unique literal `before` value from `read`.

## Share only what you need

Keep a simple task in one snippet.
Move reusable logic into `lib/`, schemas into `types/` and XState [machines](../product/terms/machine/TERM.md) into `machines/`.
From scripts and tests, import these modules with `../lib/`, `../types/` or `../machines/`.
Use `remove` for obsolete shared files.
Code checks every shared source, including unused modules, before executing the active script.
Historical experiments and test files stay outside this check.

Keep small JSON values under plain store keys.
Use `data/` for intermediate text and `artifacts/` for deliverables:

```ts
const items = [{ name: 'Ada', total: 42 }];
store('data/items.json', fmt.json(items));
store('artifacts/report.csv', fmt.csv(items));
return items.length;
```

Read an asset with `load('data/items.json')` or `{action:'read', file:'artifacts/report.csv'}`.
Check the loaded value before parsing it.
Use `store(key, undefined)` to delete an entry.
Only a successful script commits its pending writes.

## Verify shared code

```ts
{
  action: 'test',
  files: {
    'lib/double.ts': 'export const double = (n: number) => 2 * n',
    'tests/double.test.ts': `import {double} from '../lib/double';
      export function test() {
        if (double(21) !== 42) throw Error('Expected 42');
      }`,
  },
}
```

Export a zero-argument `test()` in each `tests/*.test.ts` file.
Return `true` or nothing on success; throw a specific error on failure.
Inject fakes for tools, clients, machines and models.
Code checks the test program and executes selected tests in one disposable VM without live capabilities.
Code discards test writes.
Use `file` to focus on one test, then run the full suite before handoff.
Check `failed` and the individual results.

## Recover a program

1. Request `{action:'history', limit:10}` to see recent steps, newest first.
2. Filter by script `file` or page backward with `before` set to the oldest returned step.
3. Read the listed `.zf/` execution, diagnostic or trace paths to check prior effects.
4. Save any shared changes you still need before replacing the current code.
5. Request `{action:'restore', step:2}` for an exact snapshot, or supply a numbered script `file` instead.
6. Run `check` and inspect the retained data before deciding whether to execute again.

Restoration replaces the active script, shared code and tests without running them.
It preserves current data, artifacts and plain store keys.
It restores neither host state nor a live XState [actor](../product/terms/actor/TERM.md).
Use `reset:true` only to start a new lineage without any previous workspace content.
