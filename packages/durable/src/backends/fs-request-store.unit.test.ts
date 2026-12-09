import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { JsonConfigLoader } from '@zf/config';
import { afterEach, expect, test } from 'vite-plus/test';
import type { RequestAdmissionRecord } from './contract.ts';
import { FsRequestStore } from './fs-request-store.ts';
import { RunLayout } from './layout.ts';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const record: RequestAdmissionRecord = {
  requestId: 'request',
  runId: 'run',
  kind: 'send',
  admittedAt: '2026-11-27T00:00:00.000Z',
};

test('FsRequestStore publishes exactly one complete record without exposing partial files', async () => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp('.artifacts/fs-request-');
  directories.push(dir);
  const layout = new RunLayout(dir);
  const stores = Array.from(
    { length: 10 },
    () => new FsRequestStore(layout, new JsonConfigLoader()),
  );
  const results = await Promise.all(
    stores.map((store, i) =>
      store.admitRequest('scope', {
        ...record,
        runId: `run-${String(i)}`,
        requestId: 'x'.repeat(100_000),
      }),
    ),
  );
  const winner = results.find((result) => result.admitted);
  expect(results.filter((result) => result.admitted)).toHaveLength(1);
  expect(results.every((result) => result.record.runId === winner?.record.runId)).toBe(true);
  expect(JSON.parse(await readFile(layout.requestFile('scope'), 'utf8'))).toEqual(winner?.record);
  expect(await readdir(layout.requestsDir())).toEqual([
    layout.requestFile('scope').split('/').at(-1),
  ]);
  expect(await stores[0]?.loadRequest('scope')).toEqual(winner?.record);
  await expect(stores[0]?.admitRequest('other', { ...record, requestId: '' })).rejects.toThrow();
  await expect(stores[0]?.admitRequest('', record)).rejects.toThrow(/scopeKey/);
});

test('FsRequestStore fails loudly on corrupt admission records', async () => {
  await mkdir('.artifacts', { recursive: true });
  const dir = await mkdtemp('.artifacts/fs-request-');
  directories.push(dir);
  const layout = new RunLayout(dir);
  const store = new FsRequestStore(layout, new JsonConfigLoader());
  await mkdir(layout.requestsDir());
  await writeFile(layout.requestFile('scope'), '{}');
  await expect(store.loadRequest('scope')).rejects.toThrow(/Invalid request admission/);
  await expect(store.admitRequest('scope', record)).rejects.toThrow(/Invalid request admission/);
});
