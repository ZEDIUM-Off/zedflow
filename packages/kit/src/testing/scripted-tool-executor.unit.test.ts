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
