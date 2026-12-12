import { describe, expect, test } from 'vite-plus/test';
import { CodeModeHost } from '../pi/codemode.ts';
import { compileCode } from './compile-code.ts';
import type { CompileCodeInput, CompileCodeResult } from './types.ts';

const input = (source: string, extra: Partial<CompileCodeInput> = {}): CompileCodeInput => ({
  files: { 'main.ts': source },
  entry: 'main.ts',
  globals: '',
  modules: {},
  ...extra,
});

const run = async (result: CompileCodeResult): Promise<unknown> => {
  expect(result.diagnostics).toEqual([]);
  expect(result.code).toBeTypeOf('string');
  const host = new CodeModeHost();
  try {
    const execution = await host.execute(result.code ?? 'throw Error("missing code")');
    expect(execution.ok ? undefined : execution).toBeUndefined();
    return execution.ok ? execution.value : undefined;
  } finally {
    await host.dispose();
  }
};

describe('compileCode strict virtual program', () => {
  test('runs typed async snippets with static imports and trusted bindings in QuickJS', async () => {
    const result = compileCode(
      input('import { sdk } from "zf:sdk";\nconst value = await sdk.read();\nreturn value.id;', {
        snippet: true,
        modules: {
          'zf:sdk': {
            declaration: 'export const sdk: { read(): Promise<{id:number}> };',
            expression: '({sdk:{read:async()=>({id:42})}})',
          },
        },
      }),
    );
    expect(await run(result)).toBe(42);
    expect(result.inspect({ file: 'main.ts', line: 2, column: 7 })).toContain('id: number');
    expect(result.inspect({ file: 'main.ts', line: 2, column: 7, kind: 'members' })).toContain(
      'id: number',
    );
    expect(result.inspect({ file: 'main.ts', line: 1, column: 10 })).toContain('sdk');
  });

  test('bundles relative files, re-exports, directory indices and .js/.ts imports', async () => {
    const result = compileCode(
      input('', {
        files: {
          'main.ts':
            'import { answer } from "./nested"; export async function main(){ return answer(); }',
          'nested/index.ts': 'export { answer } from "../value.js";',
          'value.ts': 'export const answer = () => 42;',
        },
      }),
    );
    expect(await run(result)).toBe(42);
  });

  test('hoists snippet imports in source order and initializes a dependency once', async () => {
    const result = compileCode(
      input('import "./first";\nimport "./second";\nimport "./first";\nreturn state;', {
        snippet: true,
        globals: 'declare const state: number[];',
        files: {
          'main.ts': 'import "./first";\nimport "./second";\nimport "./first";\nreturn state;',
          'first.ts': 'state.push(1);',
          'second.ts': 'state.push(2);',
        },
      }),
    );
    const host = new CodeModeHost();
    try {
      expect(result.diagnostics).toEqual([]);
      const output = await host.execute(`const state=[]; ${result.code ?? ''}`);
      expect(output.ok && output.value).toEqual([1, 2]);
    } finally {
      await host.dispose();
    }
  });

  test('checks unused files before emitting any runnable code', () => {
    const result = compileCode(
      input('', {
        files: {
          'main.ts': 'export async function main(){return 1;}',
          'unused.ts': 'const invalid: number = "wrong";',
        },
      }),
    );
    expect(result.code).toBeUndefined();
    expect(result.diagnostics.join('\n')).toMatch(/unused.ts:1:\d+ TS2322/);
  });

  test.each([
    'return process.env;',
    'return window.location;',
    'return document;',
    'const f = (value) => value; return f(1);',
    'const x: {a?:number} = {a:undefined}; return x;',
    'const x: string[] = []; return x[0].length;',
  ])('rejects strict type errors and absent host globals: %s', (source) => {
    const result = compileCode(input(source, { snippet: true }));
    expect(result.code).toBeUndefined();
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });

  test.each([
    '// @ts-ignore\nconst x: number="wrong";',
    '// @ts-expect-error\nconst x: number="wrong";',
    '// @ts-nocheck\nconst x: number="wrong";',
    '/// <reference path="/etc/passwd" />',
    '/// <reference types="node" />',
    'return import("xstate");',
    'return require("node:fs");',
    'const r = require; return r("xstate");',
    'import fs = require("node:fs");',
    'return import.meta;',
  ])('fails closed on forbidden syntax: %s', (source) => {
    const result = compileCode(input(source, { snippet: true }));
    expect(result.code).toBeUndefined();
    expect(result.diagnostics.join('\n')).toMatch(/not allowed|reserved/);
  });

  test.each(['xstate', 'node:fs', '/etc/passwd', '../../package.json', './missing'])(
    'blocks unmapped imports: %s',
    (specifier) => {
      const result = compileCode(
        input(`import ${JSON.stringify(specifier)}; return 1;`, { snippet: true }),
      );
      expect(result.code).toBeUndefined();
      expect(result.diagnostics.join('\n')).toContain('Cannot find module');
    },
  );

  test('only imports bare dependency types from trusted declarations, with no runtime load', async () => {
    const result = compileCode(
      input(
        'import { machine } from "zf:sdk"; export async function main(){ return machine.id; }',
        {
          modules: {
            'zf:sdk': {
              declaration:
                'import type { AnyStateMachine } from "xstate"; export const machine: AnyStateMachine;',
              expression: '({machine:{id:"local"}})',
            },
          },
        },
      ),
    );
    expect(await run(result)).toBe('local');
  });

  test('explicit xstate mapping may re-export actual package declarations', async () => {
    const result = compileCode(
      input(
        'import { createMachine } from "xstate"; export async function main(){ return createMachine({}).id; }',
        {
          modules: {
            xstate: {
              declaration: 'export * from "xstate";',
              expression: '({createMachine:()=>({id:"fake"})})',
            },
          },
        },
      ),
    );
    expect(await run(result)).toBe('fake');
  });

  test('reports snippet errors in original coordinates after multiline imports', () => {
    const result = compileCode(
      input(
        'import {\n value\n} from "zf:sdk";\nconst invalid: number = "text";\nreturn invalid;',
        {
          snippet: true,
          modules: {
            'zf:sdk': { declaration: 'export const value: number;', expression: '({value:1})' },
          },
        },
      ),
    );
    expect(result.diagnostics.join('\n')).toContain('main.ts:4:7 TS2322');
  });

  test('requires an exported promise-returning zero-argument main in module mode', () => {
    for (const source of [
      'const x = 1;',
      'export function main(){return 1;}',
      'export async function main(x:number){return x;}',
    ]) {
      const result = compileCode(input(source));
      expect(result.code).toBeUndefined();
      expect(result.diagnostics.join('\n')).toContain('Entry must export main()');
    }
  });

  test('rejects top-level await outside snippets rather than emitting invalid CommonJS', () => {
    expect(
      compileCode(input('await Promise.resolve(); export async function main(){}')).code,
    ).toBeUndefined();
  });

  test('isolates declarations and inspection between calls', () => {
    const first = compileCode(
      input('const value = {ok:1}; return value;', {
        snippet: true,
        globals: 'declare const privateName: number;',
      }),
    );
    const second = compileCode(input('return privateName;', { snippet: true }));
    expect(second.code).toBeUndefined();
    expect(first.inspect({ file: 'main.ts', line: 1, column: 7, kind: 'members' })).toContain(
      'ok: number',
    );
    expect(first.inspect({ file: '../host.ts', line: 1, column: 1 })).toContain('Invalid');
  });

  test.each([
    '../escape.ts',
    '/absolute.ts',
    'node_modules/ambient.d.ts',
    '__trusted__/contract.ts',
  ])('rejects invalid virtual filenames: %s', (name) => {
    const result = compileCode(
      input('', { entry: name, files: { [name]: 'export async function main(){}' } }),
    );
    expect(result.code).toBeUndefined();
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });
  test.each([
    { globals: 'declare const broken: MissingType;' },
    {
      globals:
        'import type {Missing} from "missing-package"; declare global { const value: Missing; }',
    },
    {
      modules: {
        'zf:sdk': { declaration: 'export const value: MissingType;', expression: '({})' },
      },
    },
    {
      modules: {
        'zf:sdk': { declaration: 'export * from "missing-package";', expression: '({})' },
      },
    },
  ])('strictly checks supplied declarations, including unresolved package imports', (extra) => {
    const result = compileCode(input('export async function main(){return 1;}', extra));
    expect(result.code).toBeUndefined();
    expect(result.diagnostics.length).toBeGreaterThan(0);
  });

  test('does not shadow trusted sandbox globals with private bundler bindings', async () => {
    const result = compileCode(
      input('return load("key") + cache + factories + edges;', {
        snippet: true,
        globals:
          'declare const load: (key:string)=>number; declare const cache:number; declare const factories:number; declare const edges:number;',
      }),
    );
    expect(result.diagnostics).toEqual([]);
    const host = new CodeModeHost();
    try {
      const output = await host.execute(
        `const load=()=>1, cache=2, factories=3, edges=4; ${result.code ?? ''}`,
      );
      expect(output.ok && output.value).toBe(10);
    } finally {
      await host.dispose();
    }
  });

  test('detects suppressions after template expressions and does not treat string data as comments', () => {
    const bad = compileCode(
      input('const x = `value ${1}`;\n// @ts-ignore\nconst bad: number="text"; return bad;', {
        snippet: true,
      }),
    );
    expect(bad.code).toBeUndefined();
    expect(bad.diagnostics.join(' ')).toContain('directives');
    expect(compileCode(input('return "// @ts-ignore";', { snippet: true })).diagnostics).toEqual(
      [],
    );
  });
});

test('lint adds unused declarations and control flow checks without polluting execution settings', () => {
  const source = 'const unused=1;return 42;return 43;';
  const lint = compileCode(input(source, { snippet: true, lint: true }));
  expect(lint.diagnostics.join('\n')).toContain('TS6133');
  expect(lint.diagnostics.join('\n')).toContain('TS7027');
  expect(compileCode(input(source, { snippet: true })).diagnostics).toEqual([]);
  expect(compileCode(input('return 42', { snippet: true, lint: true })).diagnostics).toEqual([]);
});

test('uses ordered roots only for the mounted entry while keeping resolution inside the project', async () => {
  const entry = 'scripts/001-calc.ts';
  const files = {
    [entry]: `import {n} from './math';export async function main(){return n}`,
    'lib/math.ts': 'export const n=42',
  };
  expect(compileCode(input('', { entry, files })).diagnostics.join()).toContain('TS2307');
  const mounted = input('', { entry, files, entryRoots: ['lib/'] });
  expect(await run(compileCode(mounted))).toBe(42);
  const other = { 'types/check.ts': `import {n} from './math';export const x=n` };
  expect(compileCode({ ...mounted, files: { ...files, ...other } }).diagnostics.join()).toContain(
    'TS2307',
  );
});
