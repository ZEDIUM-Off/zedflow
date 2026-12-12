import { describe, expect, test } from 'vite-plus/test';
import { InlineCodemodeSandbox, loadQuickJSWasm } from '@earendil-works/pi-codemode';
import ts from 'typescript';
import { bindSdkModules } from './index.ts';

const run = async (modules: Readonly<Record<string, object>>, body: string) => {
  const binding = bindSdkModules(modules);
  const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm(), tools: [...binding.calls] });
  try {
    return await sandbox.execute(`const sdk = ${binding.expression}; ${body}`);
  } finally {
    await sandbox.close();
  }
};

describe('bindSdkModules', () => {
  test('binds explicit nested functions, positional arguments, and bigint without exposing the host', async () => {
    const result = await run(
      {
        arithmetic: {
          nested: { sum: (a: number, b: number) => ({ sum: a + b, id: 9007199254740993n }) },
        },
      },
      `const value = await sdk.arithmetic.nested.sum(2, 3); return {sum:value.sum,id:String(value.id),kind:typeof value.id,keys:Object.keys(sdk.arithmetic)};`,
    );
    expect(result.ok && result.value).toEqual({
      sum: 5,
      id: '9007199254740993',
      kind: 'bigint',
      keys: ['nested'],
    });
  });

  test('uses collision-free deterministic internal names and only scoped discovery', () => {
    const binding = bindSdkModules({
      a: { b_c: () => 1, b: { c: () => 2 } },
      other: { hidden: () => 3 },
    });
    expect(new Set(binding.calls.map((call) => call.name)).size).toBe(3);
    expect(binding.describe('a')).toBe('a.b_c\na.b.c');
    expect(binding.describe('a.b.c')).toContain('Runtime TypeScript');
    expect(binding.describe({ query: 'hidden' })).toContain('other.hidden');
    expect(binding.describe('missing')).toContain('Unknown SDK scope');
    expect(binding.declaration).toContain('export const a:');
    const source = ts.createSourceFile(
      'sdk.d.ts',
      binding.declaration,
      ts.ScriptTarget.ESNext,
      true,
    );
    const host = ts.createCompilerHost({ noLib: true });
    const original = host.getSourceFile.bind(host);
    host.getSourceFile = (name, version, onError, create) =>
      name === 'sdk.d.ts' ? source : original(name, version, onError, create);
    expect(ts.createProgram(['sdk.d.ts'], { noLib: true }, host).getSyntacticDiagnostics()).toEqual(
      [],
    );
  });

  test('rejects classes, accessors, cycles, reserved module names, and transport grants', () => {
    class Client {
      public read(): number {
        return 1;
      }
    }
    let accessed = false;
    const accessor = Object.defineProperty({}, 'rest', {
      enumerable: true,
      get: () => {
        accessed = true;
        return () => 1;
      },
    });
    const cyclic: Record<string, object> = {};
    cyclic['self'] = cyclic;
    for (const modules of [
      { bad: new Client() },
      { bad: accessor },
      { bad: cyclic },
      { class: {} },
      { bad: { request: () => 1 } },
    ]) {
      expect(() => bindSdkModules(modules)).toThrow();
    }
    expect(accessed).toBe(false);
  });

  test('rejects callbacks before any host call and sanitizes host failures', async () => {
    let count = 0;
    const modules = {
      local: {
        read: () => {
          count++;
          return 1;
        },
        fail: () => {
          throw new Error('host-auth-secret');
        },
      },
    };
    const callback = await run(modules, 'return await sdk.local.read(() => 1);');
    expect(callback.ok).toBe(false);
    expect(count).toBe(0);
    const failure = await run(modules, 'return await sdk.local.fail();');
    expect(failure.ok).toBe(false);
    expect(JSON.stringify(failure)).not.toContain('host-auth-secret');
  });

  test('validates raw dispatch arguments and aborts before calling a host function', async () => {
    let calls = 0;
    const binding = bindSdkModules({
      local: {
        read: () => {
          calls++;
          return 1;
        },
      },
    });
    const call = binding.calls[0];
    expect(call).toBeDefined();
    if (!call) {
      throw new Error('Missing binding');
    }
    await expect(async () =>
      call.execute({ value: 1 }, { signal: new AbortController().signal }),
    ).rejects.toThrow('array');
    const controller = new AbortController();
    controller.abort();
    await expect(async () => call.execute([], { signal: controller.signal })).rejects.toThrow();
    expect(calls).toBe(0);
  });
});
