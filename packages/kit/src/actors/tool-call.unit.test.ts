import { CredentialBarrier } from '@zf/ai';
import { defineTool } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { z } from 'zod';
import { createToolCallActor, DirectToolExecutor } from './tool-call.ts';

describe('DirectToolExecutor & createToolCallActor', () => {
  test('executes registered tool, scrubs secrets, and returns JSON-serializable ToolCallResult', async () => {
    const tools = [];
    tools.push(
      defineTool({
        name: 'echo_secret',
        description: 'Echoes input',
        input: z.object({ value: z.string() }),
        output: z.object({ echoed: z.string() }),
        replay: 'safe',
        run: ({ value }) => ({ echoed: value }),
      }),
    );
    const credentials = new CredentialBarrier();
    credentials.seal('svc', 'top-secret-42');
    const executor = new DirectToolExecutor({
      tools,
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
    expect(result.output).toEqual({ echoed: 'hello [REDACTED]' });
  });

  test('returns structured failures for missing tools, disallowed tools, and thrown errors', async () => {
    const tools = [];
    tools.push(
      defineTool({
        name: 'boom',
        replay: 'unsafe',
        description: 'Always throws',
        input: z.object({}),
        output: z.string(),
        run: () => {
          throw new Error('exploded');
        },
      }),
    );
    const executor = new DirectToolExecutor({ tools });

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

  test('resolves dynamic tools, validates arguments, and propagates context with redacted streaming', async () => {
    const credentials = new CredentialBarrier();
    credentials.seal('svc', 'sealed-value');
    const signal = new AbortController().signal;
    const chunks: string[] = [];
    const tool = defineTool({
      name: 'dynamic',
      description: 'Dynamic lookup',
      replay: 'safe',
      input: z.object({ value: z.string() }),
      output: z.string(),
      run: async ({ value }, ctx) => {
        expect(ctx.signal).toBe(signal);
        expect(ctx.toolCallId).toBe('dynamic-call');
        expect(ctx.idempotencyKey).toBe('dynamic-call');
        ctx.output(value);
        const prefix = await ctx.memo('prefix', 'prefix');
        return ctx.memo('value', () => `${prefix}:${value}`);
      },
    });
    const executor = new DirectToolExecutor({
      tools: [],
      credentials,
      resolveTools: (name) => (name === tool.name ? tool : undefined),
    });
    const result = await executor.execute(
      {
        toolCallId: 'dynamic-call',
        name: 'dynamic',
        arguments: { value: 'sealed-value' },
      },
      { signal, onOutput: (chunk) => chunks.push(chunk) },
    );
    expect(result.output).toBe('prefix:[REDACTED]');
    expect(chunks).toEqual(['[REDACTED]']);
    const invalid = await executor.execute({
      toolCallId: 'invalid',
      name: 'dynamic',
      arguments: {},
    });
    expect(invalid.ok).toBe(false);
    const blocked = await new DirectToolExecutor({ tools: [tool], allowlist: [] }).execute({
      toolCallId: 'blocked',
      name: 'dynamic',
      arguments: { value: 'ignored' },
    });
    expect(blocked.error).toContain('not permitted');
  });

  test('sanitizes thrown errors and rejects non-serializable outputs', async () => {
    const tool = defineTool({
      name: 'unsafe_output',
      description: 'Invalid output',
      replay: 'unsafe',
      input: z.object({}),
      output: z.unknown(),
      run: () => new Map(),
    });
    const executor = new DirectToolExecutor({ tools: [tool] });
    const result = await executor.execute({ toolCallId: '1', name: tool.name, arguments: {} });
    expect(result.ok).toBe(false);
    const credentials = new CredentialBarrier();
    credentials.seal('svc', 'sealed-value');
    const failing = new DirectToolExecutor({
      tools: [],
      credentials,
      resolveTools: () => {
        throw new Error('Failure sealed-value');
      },
    });
    const failure = await failing.execute({ toolCallId: '2', name: 'missing', arguments: {} });
    expect(failure.error).toBe('Failure [REDACTED]');
  });

  test('forwards idempotencyKey, delegates api.memo via enq.step, and emits tool.output events', async () => {
    const observedKeys: string[] = [];
    const emitted: {
      readonly toolCallId: string;
      readonly name: string;
      readonly chunk: string;
    }[] = [];
    const tools = [];
    tools.push(
      defineTool({
        name: 'stream_and_memo',
        description: 'Streams output and memoizes steps',
        input: z.object({ label: z.string() }),
        output: z.object({ ticket: z.string(), staticVal: z.number() }),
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
    );

    const executor = new DirectToolExecutor({ tools });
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
    expect(result.output).toEqual({ ticket: 'tkt-alpha', staticVal: 42 });
    expect(observedKeys).toEqual([`${actor.address}:tc-memo-1`]);
    expect(emitted).toEqual([
      { toolCallId: 'tc-memo-1', name: 'stream_and_memo', chunk: 'start:alpha\n' },
      { toolCallId: 'tc-memo-1', name: 'stream_and_memo', chunk: 'done:tkt-alpha:42' },
    ]);
    expect(snapshot.effects?.['ticket']).toEqual({ status: 'done', output: 'tkt-alpha' });
    expect(snapshot.effects?.['static']).toEqual({ status: 'done', output: 42 });
  });
});
