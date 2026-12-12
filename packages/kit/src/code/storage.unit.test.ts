import { expect, test } from 'vite-plus/test';
import { checkSize, commitWrites, vmStore } from './storage.ts';
import { openProject } from './workspace.ts';
const base = openProject();
test('charges plain store keys and text assets against the same budget', () => {
  const store = Object.fromEntries(Array.from({ length: 256 }, (_, i) => [String(i), i]));
  const full = { ...base, store };
  expect(() => checkSize(full)).not.toThrow();
  expect(() => checkSize({ ...full, files: { 'data/in.csv': 'name' } })).toThrow('256 entries');
  expect(() =>
    checkSize({ ...base, files: { 'artifacts/out.txt': 'é'.repeat(2 * 1024 * 1024) } }),
  ).toThrow('4 MiB');
});
test('commits data paths as files and plain values as JSON, including deletes', () => {
  const set = { 'data/n.txt': '2', answer: 2, 'artifacts/a.md': 'result' };
  const project = commitWrites(base, { set, delete: [] });
  expect(project.store).toEqual({ answer: 2 });
  expect(vmStore(project)).toEqual(set);
  expect(commitWrites(project, { set: {}, delete: Object.keys(set) })).toEqual(base);
  for (const [key, value] of Object.entries({
    'data/b.json': 2,
    '../lib/x.ts': 'x',
    '.zf/manifest.json': 'x',
    constructor: 1,
  })) {
    expect(() => commitWrites(project, { set: { answer: 3, [key]: value }, delete: [] })).toThrow();
    expect(vmStore(project)).toEqual(set);
  }
});
test('legacy JSON assets move once and legacy slash keys remain removable', () => {
  const old = openProject({
    files: {},
    store: { 'data/a.json': { value: 42 }, 'cache/x': 1 },
    entry: 'main.ts',
    snippet: false,
  });
  expect(old.files['data/a.json']).toBe('{"value":42}');
  expect(old.store).toEqual({ 'cache/x': 1 });
  const next = commitWrites(old, { set: { 'data/a.json': '{}', 'cache/x': 2 }, delete: [] });
  expect(vmStore(next)).toEqual({ 'data/a.json': '{}', 'cache/x': 2 });
  expect(vmStore(commitWrites(next, { set: {}, delete: ['data/a.json', 'cache/x'] }))).toEqual({});
});
