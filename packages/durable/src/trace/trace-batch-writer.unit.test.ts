import { expect, test } from 'vite-plus/test';
import { TraceBatchWriter } from './trace-batch-writer.ts';

test('TraceBatchWriter batches each microtask and serializes batches behind in-flight writes', async () => {
  const chunks: string[] = [];
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const writer = new TraceBatchWriter('virtual', async (_file, chunk) => {
    chunks.push(chunk);
    await gate;
  });
  writer.enqueue('a\n');
  writer.enqueue('b\n');
  await Promise.resolve();
  await Promise.resolve();
  expect(chunks).toEqual(['a\nb\n']);
  writer.enqueue('c\n');
  const flushed = writer.flush();
  await Promise.resolve();
  expect(chunks).toHaveLength(1);
  release?.();
  await flushed;
  expect(chunks).toEqual(['a\nb\n', 'c\n']);
  await writer.flush();
  expect(chunks).toHaveLength(2);
});

test('TraceBatchWriter reports asynchronous errors once and permits later writes', async () => {
  let writes = 0;
  const writer = new TraceBatchWriter('virtual', async () => {
    writes += 1;
    if (writes === 1) {
      throw new Error('disk full');
    }
  });
  writer.enqueue('first\n');
  await Promise.resolve();
  await expect(writer.flush()).rejects.toThrow('disk full');
  writer.enqueue('second\n');
  await expect(writer.flush()).resolves.toBeUndefined();
  expect(writes).toBe(2);
});
