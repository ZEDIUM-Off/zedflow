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
    expect(result.outcome).toBe('completed');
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
    expect(missing.outcome).toBe('failed');
    expect(missing.error).toMatch(/Unknown tool/);

    const blocked = await executor.execute({
      toolCallId: '2',
      name: 'boom',
      arguments: {},
      allowlist: ['other'],
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.outcome).toBe('failed');
    expect(blocked.error).toMatch(/not permitted by allowlist/);

    const failed = await executor.execute({ toolCallId: '3', name: 'boom', arguments: {} });
    expect(failed.ok).toBe(false);
    expect(failed.outcome).toBe('failed');
    expect(failed.error).toBe('exploded');
  });

  test('forwards idempotencyKey, delegates api.memo via enq.step, and emits tool.output events', async () => {
    const observedKeys: string[] = [];
    const emitted: {
      readonly toolCallId: string;
      readonly name: string;
      readonly chunk: string;
    }[] = [];
    const registry = new ToolRegistry();
    registry.register(
      defineTool({
        name: 'stream_and_memo',
        description: 'Streams output and memoizes steps',
        schema: z.object({ label: z.string() }),
        replay: 'safe',
        run: async ({ label }, ctx) => {
          observedKeys.push(ctx.idempotencyKey);
          ctx.output(`start:${label}\n`);
          const ticket = await ctx.memo('ticket', () => `tkt-${label}`);
          const staticVal = await ctx.memo('static', 42);
          ctx.output(`done:${ticket}:${String(staticVal)}`);
          return { ticket, staticVal };
        },
      }),
      'project',
    );

    const executor = new RegistryToolExecutor({ registry });
    const actor = createActor(createToolCallActor(executor), {
      input: { toolCallId: 'tc-memo-1', name: 'stream_and_memo', arguments: { label: 'alpha' } },
    });
    actor.on('tool.output', (event) => {
      emitted.push({ toolCallId: event.toolCallId, name: event.name, chunk: event.chunk });
    });
    actor.start();

    const result = await toPromise(actor);
    const snapshot = actor.getSnapshot();
    expect(result.ok).toBe(true);
    expect(result.outcome).toBe('completed');
    expect(result.details).toEqual({ ticket: 'tkt-alpha', staticVal: 42 });
    expect(observedKeys).toEqual([`${actor.address}:tc-memo-1`]);
    expect(emitted).toEqual([
      { toolCallId: 'tc-memo-1', name: 'stream_and_memo', chunk: 'start:alpha\n' },
      { toolCallId: 'tc-memo-1', name: 'stream_and_memo', chunk: 'done:tkt-alpha:42' },
    ]);
    expect(snapshot.effects?.['ticket']).toEqual({ status: 'done', output: 'tkt-alpha' });
    expect(snapshot.effects?.['static']).toEqual({ status: 'done', output: 42 });
  });
});
