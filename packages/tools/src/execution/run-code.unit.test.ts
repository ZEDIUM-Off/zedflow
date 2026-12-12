import { describe, expect, test } from 'vite-plus/test';
import type { CodemodeTool } from '@earendil-works/pi-codemode';
import type { ToolMemoFn } from '../custom/define-tool.ts';
import { runCode, SafeExecutionError } from './index.ts';
import type { CodeExecutionOptions } from './index.ts';

const fixtureMemo = () => {
  const values = new Map<string, unknown>();
  let interruptCommit = false;
  const memo: ToolMemoFn = async <T>(key: string, value: T | (() => T | Promise<T>)) => {
    if (values.has(key)) {
      return values.get(key) as T;
    }
    const result = typeof value === 'function' ? await (value as () => T | Promise<T>)() : value;
    if (interruptCommit && key.endsWith(':committed')) {
      interruptCommit = false;
      throw new Error('Simulated process loss before durable commit');
    }
    values.set(key, result);
    return result;
  };
  return {
    memo,
    values,
    loseNextCommit: () => {
      interruptCommit = true;
    },
  };
};

const tool: CodemodeTool = {
  name: 'effect',
  execute: () => {
    throw new Error('Never dispatch directly');
  },
};
const options = (
  memo: ToolMemoFn,
  overrides: Partial<CodeExecutionOptions> = {},
): CodeExecutionOptions => ({
  tools: [tool],
  globals: [],
  signal: new AbortController().signal,
  timeoutMs: 3000,
  memoryLimitBytes: 32 * 1024 * 1024,
  maxCalls: 10,
  memo,
  policy: () => 'safe',
  execute: async (call) => call.args,
  ...overrides,
});
const resultKey = 'codeExecution:v1:result';

const message = (result: Awaited<ReturnType<typeof runCode>>) =>
  result.ok ? '' : result.error.message;

describe('runCode durable Pi execution', () => {
  test('caches final results and replays seed, clock, outcomes and delivery timestamps', async () => {
    const journal = fixtureMemo();
    let executions = 0;
    const config = options(journal.memo, { execute: async () => ++executions });
    const code =
      'const before = [Date.now(), Math.random()]; const value = await tools.effect({x:1}); return [before, value, Date.now(), Math.random()];';
    const initial = await runCode(code, config);
    expect(initial.ok, message(initial)).toBe(true);
    expect(await runCode(code, config)).toEqual(initial);
    journal.values.delete(resultKey);
    const replay = await runCode(code, config);
    expect(replay.ok && replay.value).toEqual(initial.ok && initial.value);
    expect(executions).toBe(1);
    expect(journal.values.get('codeExecution:v1:call:1:committed')).toMatchObject({
      seq: 1,
      now: initial.ok ? (initial.value as unknown[][])[2] : 0,
    });
  });

  test.each(['safe', 'unsafe', 'unknown'] as const)(
    'interrupted %s effects retry only when explicitly safe',
    async (policy) => {
      const journal = fixtureMemo();
      let executions = 0;
      journal.loseNextCommit();
      const config = options(journal.memo, {
        policy: () => policy as 'safe' | 'unsafe',
        execute: async () => ++executions,
      });
      const code = 'return await tools.effect({x:1});';
      expect((await runCode(code, config)).ok).toBe(false);
      const retry = await runCode(code, config);
      expect(retry.ok).toBe(policy === 'safe');
      expect(executions).toBe(policy === 'safe' ? 2 : 1);
      if (policy !== 'safe') {
        expect(message(retry)).toContain('outcome unknown');
        expect(message(retry)).toContain('automatic retry blocked');
      }
    },
  );

  test('committed failures replay without reexecuting and never expose host exception secrets', async () => {
    const journal = fixtureMemo();
    let executions = 0;
    const config = options(journal.memo, {
      execute: async () => {
        executions++;
        throw new Error('credential-secret-' + 'x'.repeat(10000));
      },
    });
    const code = 'try { await tools.effect({}); } catch (e) { return e.message; }';
    const initial = await runCode(code, config);
    expect(initial.ok && initial.value).toBe('Host call failed');
    journal.values.delete(resultKey);
    const replay = await runCode(code, config);
    expect(replay.ok && replay.value).toBe('Host call failed');
    expect(executions).toBe(1);
    expect(JSON.stringify([...journal.values])).not.toContain('credential-secret');
  });

  test('serializes parallel host effects and keeps Promise.race ordering on replay', async () => {
    const journal = fixtureMemo();
    const observed: unknown[] = [];
    const config = options(journal.memo, {
      execute: async (call) => {
        observed.push(call.args);
        await new Promise((resolve) => setTimeout(resolve, 5));
        return call.args;
      },
    });
    const code =
      'const a=tools.effect(1), b=tools.effect(2); return [await Promise.race([a,b]), await Promise.all([a,b])];';
    const initial = await runCode(code, config);
    expect(initial.ok && initial.value).toEqual([1, [1, 2]]);
    expect(observed).toEqual([1, 2]);
    journal.values.delete(resultKey);
    const replay = await runCode(code, config);
    expect(replay.ok && replay.value).toEqual([1, [1, 2]]);
    expect(observed).toEqual([1, 2]);
  });

  test('dispatches spread globals through execute with their target and complete argument array', async () => {
    const journal = fixtureMemo();
    const config = options(journal.memo, {
      globals: [{ ...tool, name: 'lookup', spread: true }],
      execute: async (call) => [call.target, call.name, call.args],
    });
    const result = await runCode('return await lookup("a", 2);', config);
    expect(result.ok && result.value).toEqual(['global', 'lookup', ['a', 2]]);
  });

  test('fails closed on edited program, declarations, policy, limits, VM or argument identity', async () => {
    const journal = fixtureMemo();
    let executions = 0;
    const config = options(journal.memo, { execute: async () => ++executions });
    const code = 'return await tools.effect(1);';
    expect((await runCode(code, config)).ok).toBe(true);
    expect(message(await runCode(code + ' ', config))).toContain('environment changed');
    expect(message(await runCode(code, { ...config, maxCalls: 11 }))).toContain(
      'environment changed',
    );
    expect(message(await runCode(code, { ...config, policy: () => 'unsafe' }))).toContain(
      'environment changed',
    );
    expect(
      message(await runCode(code, { ...config, tools: [{ ...tool, description: 'changed' }] })),
    ).toContain('environment changed');
    journal.values.set('codeExecution:v1:vm', 'other VM');
    expect(message(await runCode(code, config))).toContain('fingerprint changed');
    journal.values.delete('codeExecution:v1:vm');
    journal.values.delete(resultKey);
    journal.values.set('codeExecution:v1:call:1:identity', 'different args');
    expect(message(await runCode(code, config))).toContain('arguments or order changed');
    expect(executions).toBe(1);
  });

  test('enforces maxCalls for sequential and parallel calls, including globals', async () => {
    const journal = fixtureMemo();
    let executions = 0;
    const config = options(journal.memo, { maxCalls: 1, execute: async () => ++executions });
    const result = await runCode('await tools.effect(1); return await tools.effect(2);', config);
    expect(message(result)).toContain('maxCalls');
    expect(executions).toBe(1);
    const parallel = await runCode(
      'return await Promise.all([lookup(1), lookup(2)]);',
      options(fixtureMemo().memo, {
        globals: [{ ...tool, name: 'lookup' }],
        maxCalls: 1,
      }),
    );
    expect(message(parallel)).toContain('maxCalls');
    expect(
      message(
        await runCode(
          'return await tools.effect(1);',
          options(fixtureMemo().memo, { maxCalls: 0 }),
        ),
      ),
    ).toContain('maxCalls');
  });

  test('cancels host effects, leaves them uncommitted, and allows safe restart', async () => {
    const journal = fixtureMemo();
    const controller = new AbortController();
    let hostSignal: AbortSignal | undefined;
    const config = options(journal.memo, {
      signal: controller.signal,
      execute: async (_call, signal) => {
        hostSignal = signal;
        controller.abort();
        return 1;
      },
    });
    const result = await runCode('return await tools.effect(1);', config);
    expect(!result.ok && result.error.kind).toBe('aborted');
    expect(hostSignal?.aborted).toBe(true);
    expect(journal.values.has('codeExecution:v1:call:1:committed')).toBe(false);
    const retry = await runCode('return await tools.effect(1);', {
      ...config,
      signal: new AbortController().signal,
      execute: async () => 2,
    });
    expect(retry.ok && retry.value).toBe(2);
  });

  test('deadline covers noncooperative host effects and computing workers', async () => {
    const host = await runCode(
      'return await tools.effect(1);',
      options(fixtureMemo().memo, {
        timeoutMs: 500,
        execute: () => new Promise(() => {}),
      }),
    );
    expect(!host.ok && host.error.kind).toBe('timeout');
    const computing = await runCode(
      'while (true) {}',
      options(fixtureMemo().memo, { timeoutMs: 500 }),
    );
    expect(!computing.ok && computing.error.kind).toBe('timeout');
  });

  test('handles early cancellation, invalid limits, memory exhaustion and bounded script errors', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(
      message(
        await runCode('return 1;', options(fixtureMemo().memo, { signal: controller.signal })),
      ),
    ).toContain('aborted');
    expect(
      message(await runCode('return 1;', options(fixtureMemo().memo, { timeoutMs: Infinity }))),
    ).toContain('Invalid');
    const memory = await runCode(
      'return "x".repeat(100000000);',
      options(fixtureMemo().memo, { memoryLimitBytes: 4 * 1024 * 1024 }),
    );
    expect(memory.ok).toBe(false);
    const script = await runCode('throw new Error("x".repeat(5000));', options(fixtureMemo().memo));
    expect(message(script)).toHaveLength(1024);
  });

  test('store participates in execution and fingerprint; delivery observers run on cached and VM replay', async () => {
    const journal = fixtureMemo();
    const observed: unknown[] = [];
    const config = options(journal.memo, {
      store: { input: 42 },
      onDelivery: (call, outcome) => observed.push([call.id, outcome]),
    });
    const code = 'return await tools.effect(load("input"));';
    expect((await runCode(code, config)).ok).toBe(true);
    expect((await runCode(code, config)).ok).toBe(true);
    journal.values.delete(resultKey);
    expect((await runCode(code, config)).ok).toBe(true);
    expect(observed).toEqual(Array.from({ length: 3 }, () => [1, { ok: true, value: 42 }]));
    expect(message(await runCode(code, { ...config, store: { input: 43 } }))).toContain(
      'environment changed',
    );
  });

  test('explicit SafeExecutionError is bounded and shown while ordinary host exceptions remain redacted', async () => {
    const result = await runCode(
      'try { await tools.effect(1); } catch (e) { return e.message; }',
      options(fixtureMemo().memo, {
        execute: async () => {
          throw new SafeExecutionError('safe-' + 'x'.repeat(2000));
        },
      }),
    );
    expect(result.ok && typeof result.value === 'string' && result.value.startsWith('safe-')).toBe(
      true,
    );
    expect(result.ok && (result.value as string).length).toBe(1024);
  });

  test('does not silently cache success when the script abandons an already-started unsafe effect', async () => {
    const journal = fixtureMemo();
    let unsafeExecutions = 0;
    const config = options(journal.memo, {
      tools: [
        { ...tool, name: 'quick' },
        { ...tool, name: 'unsafe' },
      ],
      policy: (name) => (name === 'quick' ? 'safe' : 'unsafe'),
      execute: async (call) => {
        if (call.name === 'quick') {
          return 1;
        }
        unsafeExecutions++;
        return new Promise(() => {});
      },
    });
    const code = 'const quick=tools.quick(1); void tools.unsafe(2); return await quick;';
    const result = await runCode(code, config);
    expect(message(result)).toContain('interrupted unsafe');
    expect(journal.values.has(resultKey)).toBe(false);
    expect(message(await runCode(code, config))).toContain('interrupted unsafe');
    expect(unsafeExecutions).toBe(1);
  });
});
