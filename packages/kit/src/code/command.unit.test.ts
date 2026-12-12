import { expect, test } from 'vite-plus/test';
import { parseCommand, actionFor } from './command.ts';

test('rejects attempts to mutate generated metadata, overwrite numbered paths, or bypass the source roots', () => {
  for (const file of [
    'scripts/001-foo.ts',
    '.zf/manifest.json',
    '.zf/manifest.toon',
    'data/code.ts',
    'lib/a.js',
    'other/test.ts',
    'tests/helper.ts',
    'artifacts/../lib/a.ts',
    'lib/node_modules/a.ts',
    'lib/x.d.ts',
  ]) {
    expect(() => parseCommand({ files: { [file]: 'x' } }), file).toThrow();
    expect(() => parseCommand({ remove: [file] }), file).toThrow();
  }
  for (const name of ['../test', '', 'slug_', 'Uppercase', 'a'.repeat(49)]) {
    expect(() => parseCommand({ name, source: 'return 1' })).toThrow();
  }
  expect(() =>
    parseCommand({ edits: [{ file: '.zf/manifest.json', before: 'a', after: 'b' }] }),
  ).toThrow();
});
test('disallows ambiguous targets and mixing browsing or restoration with changes', () => {
  for (const command of [
    { action: 'restore' },
    { action: 'restore', file: 'scripts/001-a.ts', step: 1 },
    { action: 'restore', step: 1, source: 'return 1' },
    { action: 'read', file: '.zf/manifest.json', step: 1 },
    { action: 'run', file: 'scripts/001-a.ts' },
    { action: 'list', reset: true },
    { action: 'history', remove: ['x.ts'] },
    { action: 'api', source: '1' },
    { action: 'history', limit: 51 },
    { step: 2 },
    { before: 1 },
    { query: 'tools' },
    { line: 1 },
    { kind: 'members' },
    { resources: [] },
  ]) {
    expect(() => parseCommand(command)).toThrow();
  }
});
test('does not silently execute an older program on shared changes', () => {
  const action = (args: unknown) => actionFor(parseCommand(args));
  expect(action({ files: { 'lib/a.ts': 'const x=1' } })).toBe('save');
  expect(action({ edits: [{ file: 'data/a.txt', before: 'a', after: 'b' }] })).toBe('save');
  expect(action({ edits: [{ file: 'main.ts', before: 'a', after: 'b' }] })).toBe('run');
  expect(action({ reset: true })).toBe('save');
  expect(action({ action: 'check', source: 'return 42' })).toBe('check');
});
