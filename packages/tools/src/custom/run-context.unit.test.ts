import { expect, test } from 'vite-plus/test';
import { createToolRunContext } from './run-context.ts';

test('creates isolated context with first-write-wins memo and optional cancellation', async () => {
  const signal = new AbortController().signal;
  const ctx = createToolRunContext('call', signal);
  expect(ctx.signal).toBe(signal);
  expect(ctx.idempotencyKey).toBe('call');
  expect(await ctx.memo('key', () => 'first')).toBe('first');
  expect(await ctx.memo('key', () => 'second')).toBe('first');
  expect(await createToolRunContext('next').memo('key', 'next')).toBe('next');
  expect(createToolRunContext('next')).not.toHaveProperty('signal');
  ctx.output('ignored');
});
