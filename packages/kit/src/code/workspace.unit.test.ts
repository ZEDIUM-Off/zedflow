import { expect, test } from 'vite-plus/test';
import { parseCommand, updateWorkspace } from './workspace.ts';

const initial = updateWorkspace(undefined, { source: 'return 22' });
test('keeps snippet mode during inspection, switches on entry replacement, and resets stored values', () => {
  const previous = { ...initial, store: { key: 42 } };
  expect(updateWorkspace(previous, { action: 'inspect' })).toEqual(previous);
  const files = { 'main.ts': 'export async function main(){return 22}' };
  expect(updateWorkspace(previous, { files })).toMatchObject({
    files: { 'scripts/002-script.ts': files['main.ts'] },
    snippet: false,
    store: { key: 42 },
  });
  expect(updateWorkspace(previous, { reset: true })).toMatchObject({
    files: {},
    snippet: false,
    store: {},
  });
});

test('edits are literal, unique and transactional', () => {
  const edit = { file: 'main.ts', before: '22', after: '$&' };
  expect(updateWorkspace(initial, { edits: [edit] }).files).toEqual({
    'scripts/001-script.ts': 'return $&',
  });
  expect(() => updateWorkspace(initial, { edits: [{ ...edit, before: '2' }] })).toThrow(
    'exactly one',
  );
  expect(initial.files[initial.entry]).toBe('return 22');
});

test('limits workspace bytes, file count and virtual paths independently', () => {
  const files = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`${i}.ts`, '']));
  expect(() => updateWorkspace(initial, { files })).toThrow('64 files');
  expect(() => updateWorkspace(initial, { source: 'é'.repeat(270000) })).toThrow('512 KiB');
  for (const file of ['../foo.ts', 'node_modules/a.ts', '/etc/passwd', 'trick.d.ts']) {
    expect(() => parseCommand({ files: { [file]: '' } })).toThrow();
  }
});
