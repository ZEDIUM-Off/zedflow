import { afterEach, describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { defineTool } from '../custom/define-tool.ts';
import { CodeModeHost } from './codemode.ts';

const activeHosts: CodeModeHost[] = [];

const trackHost = (host: CodeModeHost): CodeModeHost => {
  activeHosts.push(host);
  return host;
};

afterEach(async () => {
  await Promise.all(activeHosts.splice(0).map((host) => host.dispose()));
});

describe('CodeModeHost and toCodemodeTool', () => {
  test('executes sandboxed JS invoking a Zod defineTool via toCodemodeTool', async () => {
    const multiply = defineTool({
      name: 'multiply',
      description: 'Multiplies two numbers',
      input: z.object({ a: z.number(), b: z.number() }).strict(),
      replay: 'safe',
      run: ({ a, b }) => ({ product: a * b }),
    });
    const host = trackHost(new CodeModeHost({ tools: [multiply], timeoutMs: 5000 }));
    expect(host.listTools().map((tool) => tool.name)).toEqual(['multiply']);

    const result = await host.execute(
      'const res = await tools.multiply({ a: 6, b: 7 }); return res.product;',
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe(42);
      expect(result.calls).toHaveLength(1);
      expect(result.calls[0]?.name).toBe('multiply');
      expect(result.calls[0]?.status).toBe('ok');
    }
  });

  test('surfaces Zod validation errors as script errors without crashing host', async () => {
    const strictTool = defineTool({
      name: 'require_text',
      replay: 'safe',
      description: 'Requires non-empty string',
      input: z.object({ text: z.string().min(1) }).strict(),
      run: ({ text }) => text.toUpperCase(),
    });
    const host = trackHost(new CodeModeHost({ tools: [strictTool] }));
    const result = await host.execute('return await tools.require_text({ text: "" });');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('script');
      expect(result.error.message).toContain('Invalid configuration');
    }
  });

  test('supports dynamic registerTool and unregisterTool before disposal', async () => {
    const host = trackHost(new CodeModeHost());
    host.registerTool(
      defineTool({
        name: 'ping',
        replay: 'safe',
        description: 'Returns pong',
        run: (_input: Record<string, unknown>) => 'pong',
      }),
    );
    expect(host.listTools().map((tool) => tool.name)).toEqual(['ping']);

    const result = await host.execute('return await tools.ping({});');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe('pong');
    }

    expect(host.unregisterTool('ping')).toBe(true);
    expect(host.unregisterTool('ping')).toBe(false);
    expect(host.listTools()).toEqual([]);
  });

  test('interrupts runaway computation with interruptBudget and enforces dispose lifecycle', async () => {
    const host = trackHost(new CodeModeHost({ interruptBudget: 1000 }));
    const timeoutResult = await host.execute('while (true) {}');
    expect(timeoutResult.ok).toBe(false);
    if (!timeoutResult.ok) {
      expect(timeoutResult.error.kind).toBe('timeout');
    }

    expect(host.isDisposed()).toBe(false);
    await host.dispose();
    await host.dispose();
    expect(host.isDisposed()).toBe(true);
    await expect(host.execute('return 1;')).rejects.toThrowError('CodeModeHost has been disposed');
  });
});
