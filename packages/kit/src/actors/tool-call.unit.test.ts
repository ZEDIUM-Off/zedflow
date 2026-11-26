import { CredentialBarrier } from '@zf/ai';
import { defineTool, ToolRegistry } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { z } from 'zod';
import { createToolCallActor, RegistryToolExecutor } from './tool-call.ts';

describe('RegistryToolExecutor & createToolCallActor', () => {
  test('executes registered tool, scrubs secrets, and returns JSON-serializable ToolCallResult', async () => {
    const registry = new ToolRegistry();
    registry.register(
      defineTool({
        name: 'echo_secret',
        description: 'Echoes input',
        schema: z.object({ value: z.string() }),
        run: ({ value }) => ({ echoed: value }),
      }),
      'project',
    );
    const credentials = new CredentialBarrier();
    credentials.seal('svc', 'top-secret-42');
    const executor = new RegistryToolExecutor({
      registry,
      credentials,
      allowlist: ['echo_secret'],
    });
    const actor = createActor(createToolCallActor(executor), {
      input: {
        toolCallId: 'tc-1',
        name: 'echo_secret',
        arguments: { value: 'hello top-secret-42' },
      },
    });
    actor.start();

    const result = await toPromise(actor);
    expect(result.ok).toBe(true);
    expect(result.text).toContain('[REDACTED]');
    expect(result.text).not.toContain('top-secret-42');
    expect(result.details).toEqual({ echoed: 'hello [REDACTED]' });
  });

  test('returns structured failures for missing tools, disallowed tools, and thrown errors', async () => {
    const registry = new ToolRegistry();
    registry.register(
      defineTool({
        name: 'boom',
        description: 'Always throws',
        schema: z.object({}),
        run: () => {
          throw new Error('exploded');
        },
      }),
      'project',
    );
    const executor = new RegistryToolExecutor({ registry });

    const missing = await executor.execute({ toolCallId: '1', name: 'nope', arguments: {} });
    expect(missing.ok).toBe(false);
    expect(missing.error).toMatch(/Unknown tool/);

    const blocked = await executor.execute({
      toolCallId: '2',
      name: 'boom',
      arguments: {},
      allowlist: ['other'],
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.error).toMatch(/not permitted by allowlist/);

    const failed = await executor.execute({ toolCallId: '3', name: 'boom', arguments: {} });
    expect(failed.ok).toBe(false);
    expect(failed.error).toBe('exploded');
  });
});
