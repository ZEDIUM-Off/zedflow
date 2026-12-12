import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { expect, test } from 'vite-plus/test';
import { archiveFor, CodeArchive } from './archive.ts';

const workspace = {
  entry: 'main.ts',
  snippet: true,
  files: { 'main.ts': 'return 42' },
  store: { n: 21 },
};
const trace = { toolCallId: 'first', ok: true, text: '42', output: 42, calls: [] };

test('isolates default revisions by system and protects saved objects from later mutations', () => {
  const system = {};
  const archive = archiveFor(system);
  const head = archive.save(workspace, trace);
  expect(archiveFor(system)).toBe(archive);
  expect(() => archiveFor({}).read(head)).toThrow('Missing');
  expect(archive.save(workspace, trace)).toBe(head);
  expect(archive.read(head)).toEqual({ ...workspace, trace });
  const next = archive.save({ ...workspace, store: {} }, { ...trace, parent: head });
  expect(archive.read(next).trace.parent).toBe(head);
  expect(archive.read(head).store).toEqual({ n: 21 });
});

test('verifies revision names and hashes when reopening a private disk archive', () => {
  const dir = mkdtempSync('.artifacts/archive-');
  try {
    const head = new CodeArchive(dir).save(workspace, trace);
    const archive = new CodeArchive(dir);
    expect(() => archive.read('../' + head)).toThrow('Invalid');
    const path = join(dir, head);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    writeFileSync(path, gzipSync('{}'));
    expect(() => archive.read(head)).toThrow('Corrupt');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
