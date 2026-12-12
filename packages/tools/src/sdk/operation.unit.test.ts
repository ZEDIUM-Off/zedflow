import { expect, test, vi } from 'vite-plus/test';
import { z } from 'zod';
import { sdkOperation } from './operation.ts';
import { bindSdkModules } from './bind-sdk-modules.ts';

test('publishes the host schema and checks the input, output and lifetime at the call boundary', async () => {
  const execute = vi.fn(async ({ count }: { count: number }) => count);
  const count = sdkOperation({
    input: z.strictObject({ count: z.number() }),
    output: z.number().positive(),
    description: 'Count items',
    execute,
  });
  const binding = bindSdkModules({ stats: { count } });
  expect(binding.declaration).toContain('Promise<number>');
  expect(binding.describe('stats.count')).toContain('Count items');
  const op = binding.calls[0];
  if (!op) {
    throw Error('Missing SDK function');
  }
  const controller = new AbortController();
  const invoke = (input: unknown[]) =>
    Promise.resolve(op.execute(input, { signal: controller.signal }));
  await expect(invoke([{ count: 'wrong' }])).rejects.toThrow();
  await expect(invoke([{ count: 1 }, {}])).rejects.toThrow();
  expect(execute).not.toHaveBeenCalled();
  await expect(invoke([{ count: -1 }])).rejects.toThrow();
  expect(await invoke([{ count: 3 }])).toEqual(['value', 3]);
  expect(execute).toHaveBeenLastCalledWith({ count: 3 }, controller.signal);
  controller.abort();
  await expect(invoke([{ count: 2 }])).rejects.toThrow();
  expect(execute).toHaveBeenCalledTimes(2);
});
