import type { CodeWorkspace } from './archive.ts';
import { assetPath, isAsset } from './paths.ts';
import type { CodemodeResult } from '@zf/tools';

export const selectFiles = (
  files: CodeWorkspace['files'],
  kind: 'code' | 'assets',
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(files).filter(([file]) => isAsset(file) === (kind === 'assets')),
  );
export const vmStore = (workspace: CodeWorkspace): Record<string, unknown> => ({
  ...workspace.store,
  ...selectFiles(workspace.files, 'assets'),
});
const byteSize = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));
// Allow oversized legacy snapshots to shrink without authorizing any growth above a limit.
const exceeds = (size: number, limit: number, previous: () => number): boolean =>
  size > limit && size > previous();
export const checkSize = (workspace: CodeWorkspace, prior?: CodeWorkspace): void => {
  const sources = selectFiles(workspace.files, 'code');
  if (
    Object.keys(sources).length > 64 ||
    exceeds(byteSize(sources), 512 * 1024, () =>
      prior ? byteSize(selectFiles(prior.files, 'code')) : 0,
    )
  ) {
    throw new Error('Workspace exceeds 64 files or 512 KiB of code');
  }
  const data = vmStore(workspace);
  if (
    exceeds(Object.keys(data).length, 256, () =>
      prior ? Object.keys(vmStore(prior)).length : 0,
    ) ||
    exceeds(byteSize(data), 4 * 1024 * 1024, () => (prior ? byteSize(vmStore(prior)) : 0))
  ) {
    throw new Error('Store exceeds 256 entries or 4 MiB');
  }
};
const plainKey = (key: string, store: CodeWorkspace['store']): boolean => {
  if (Object.hasOwn(store, key)) {
    return true;
  }
  if (
    !key.includes('/') &&
    !key.includes('\\') &&
    key !== '.zf' &&
    !['__proto__', 'constructor', 'prototype'].includes(key) &&
    key.length <= 180
  ) {
    return true;
  }
  if (!assetPath.safeParse(key).success) {
    throw new Error('Store paths must be text files under data/ or artifacts/');
  }
  return false;
};
const assign = (
  store: Record<string, unknown>,
  files: Record<string, string>,
  key: string,
  value: unknown,
): void => {
  if (plainKey(key, store)) {
    store[key] = value;
  } else if (typeof value === 'string') {
    files[key] = value;
  } else {
    throw new Error('Use fmt to store text in data/ or artifacts/');
  }
};
export const commitWrites = <T extends CodeWorkspace>(
  workspace: T,
  writes: Extract<CodemodeResult, { ok: true }>['storeWrites'],
): T => {
  const files = { ...workspace.files };
  const store = { ...workspace.store };
  for (const [key, value] of Object.entries(writes.set)) {
    assign(store, files, key, value);
  }
  for (const key of writes.delete) {
    if (plainKey(key, store)) {
      delete store[key];
    } else {
      delete files[key];
    }
  }
  const next = { ...workspace, files, store };
  checkSize(next, workspace);
  return next;
};
