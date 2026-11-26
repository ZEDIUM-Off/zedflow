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
    expect(ok).toMatchObject({ ok: true, text: 'hi Ada' });

    const denied = await executor.execute({
      toolCallId: '2',
      name: 'greet',
      arguments: { name: 'Ada' },
      allowlist: ['other'],
    });
    expect(denied.ok).toBe(false);
    expect(denied.error).toMatch(/allowlist/);

    const missing = await executor.execute({ toolCallId: '3', name: 'missing', arguments: {} });
    expect(missing.ok).toBe(false);
    expect(missing.error).toMatch(/Unknown tool/);

    const thrown = await executor.execute({ toolCallId: '4', name: 'fail', arguments: {} });
    expect(thrown.ok).toBe(false);
    expect(thrown.error).toBe('boom');
    expect(executor.calls).toHaveLength(4);
  });
});
