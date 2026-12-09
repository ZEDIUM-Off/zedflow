import { defineTool } from '@zf/tools';
import { z } from 'zod';
import { describe, expect, test } from 'vite-plus/test';
import { ScriptedToolExecutor } from './scripted-tool-executor.ts';

describe('ScriptedToolExecutor', () => {
  test('runs registered handlers and converts unknown, disallowed, and throwing tools to structured errors', async () => {
    const executor = new ScriptedToolExecutor({
      greet: (input) => ({ text: `hi ${String(input.arguments['name'])}` }),
    }).register('fail', () => {
      throw new Error('boom');
    });

    const ok = await executor.execute({
      toolCallId: '1',
      name: 'greet',
      arguments: { name: 'Ada' },
    });
    expect(ok).toMatchObject({ ok: true, outcome: 'completed', text: 'hi Ada' });

    const denied = await executor.execute({
      toolCallId: '2',
      name: 'greet',
      arguments: { name: 'Ada' },
      allowlist: ['other'],
    });
    expect(denied.ok).toBe(false);
    expect(denied.outcome).toBe('failed');
    expect(denied.error).toMatch(/allowlist/);

    const missing = await executor.execute({ toolCallId: '3', name: 'missing', arguments: {} });
    expect(missing.ok).toBe(false);
    expect(missing.outcome).toBe('failed');
    expect(missing.error).toMatch(/Unknown tool/);

    const thrown = await executor.execute({ toolCallId: '4', name: 'fail', arguments: {} });
    expect(thrown.ok).toBe(false);
    expect(thrown.outcome).toBe('failed');
    expect(thrown.error).toBe('boom');
    expect(executor.calls).toHaveLength(4);
  });

  test('preserves explicit interrupted and restart_limit outcomes', async () => {
    const executor = new ScriptedToolExecutor({
      deploy: () => ({
        outcome: 'interrupted',
        text: 'partial',
        error: 'interrupted during restart',
      }),
      retry: () => ({ outcome: 'restart_limit', text: '' }),
    });

    const interrupted = await executor.execute({ toolCallId: '1', name: 'deploy', arguments: {} });
    expect(interrupted).toMatchObject({
      ok: false,
      outcome: 'interrupted',
      text: 'partial',
      error: 'interrupted during restart',
    });

    const limited = await executor.execute({ toolCallId: '2', name: 'retry', arguments: {} });
    expect(limited).toMatchObject({ ok: false, outcome: 'restart_limit' });
  });
});

describe('ScriptedToolExecutor real tools', () => {
  test('passes through to real tools, forwards execution context, and prefers scripts', async () => {
    const tool = defineTool({
      name: 'echo',
      description: 'Echo a message',
      replay: 'safe',
      input: z.object({ message: z.string() }),
      output: z.string(),
      run: async ({ message }, ctx) => {
        ctx.output(ctx.idempotencyKey);
        return ctx.memo('message', () => message);
      },
    });
    const executor = new ScriptedToolExecutor({}, [tool]);
    const chunks: string[] = [];
    const input = { toolCallId: '1', name: 'echo', arguments: { message: 'real' } };
    const result = await executor.execute(input, {
      idempotencyKey: 'key',
      onOutput: (chunk) => chunks.push(chunk),
    });
    expect(result).toMatchObject({ ok: true, output: 'real', text: 'real' });
    expect(chunks).toEqual(['key']);
    executor.register('echo', () => ({ text: 'script', output: { source: 'script' } }));
    expect(await executor.execute(input)).toMatchObject({
      text: 'script',
      output: { source: 'script' },
    });
    expect(await executor.execute({ ...input, arguments: {} })).toMatchObject({ ok: true });
    expect(await executor.execute({ ...input, allowlist: [] })).toMatchObject({ ok: false });
    expect(executor.calls).toHaveLength(4);
  });

  test('preserves real tool validation failures and aborts', async () => {
    const tool = defineTool({
      name: 'validate',
      description: 'Validate arguments',
      replay: 'safe',
      input: z.object({ message: z.string() }),
      output: z.string(),
      run: ({ message }, ctx) => {
        ctx.signal?.throwIfAborted();
        return message;
      },
    });
    const executor = new ScriptedToolExecutor({}, [tool]);
    expect(
      await executor.execute({ toolCallId: '1', name: 'validate', arguments: {} }),
    ).toMatchObject({ ok: false, outcome: 'failed' });
    expect(
      await executor.execute(
        { toolCallId: '2', name: 'validate', arguments: { message: 'x' } },
        {
          signal: AbortSignal.abort(),
        },
      ),
    ).toMatchObject({ ok: false, outcome: 'failed' });
  });
});
