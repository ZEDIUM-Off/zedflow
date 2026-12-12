import {
  codeCall,
  CodeArchive,
  createCodeRevisionTool,
  type CodeCallOptions,
  type CodeCallResult,
} from '@zf/kit';
import { defineTool } from '@zf/tools';
import { createActor, toPromise } from 'xstate';
import { test, expect } from 'vite-plus/test';
import { z } from 'zod';

const session = (options: CodeCallOptions = {}, start?: string) => {
  const archive = options.archive ?? new CodeArchive();
  const logic = codeCall.configure({ ...options, archive });
  let head = start;
  let seq = 0;
  const call = async (args: Record<string, unknown>): Promise<CodeCallResult> => {
    const input = {
      name: 'codemode',
      toolCallId: `turn-${++seq}`,
      arguments: args,
      ...(head ? { revision: head } : {}),
    };
    const result = await toPromise(createActor(logic, { input }).start());
    if (result.revision !== undefined) {
      head = result.revision ?? undefined;
    }
    return result;
  };
  return {
    call,
    archive,
    head: () => head ?? '',
    snapshot: () => archive.read(head ?? ''),
    read: async (file: string, step?: number) =>
      (await call({ action: 'read', file, ...(step ? { step } : {}) })).text,
  };
};
const counter = () => {
  let calls = 0;
  const tool = defineTool({
    name: 'count',
    replay: 'unsafe',
    description: 'Counter',
    input: z.object({}),
    output: z.number(),
    run: () => ++calls,
  });
  return { tool, count: () => calls };
};

test('distinguishes a new script, a correction and a new execution after context loss', async () => {
  const { call, read, head, snapshot } = session();
  const source = 'const n:number="bad"; return n';
  const bad = await call({ name: 'collect', source });
  expect(bad.error).toContain('scripts/001-collect.ts:1:7 TS2322');
  expect(await read('.zf/diagnostics/1.json')).toContain('TS2322');
  const edit = { file: 'main.ts', before: '"bad"', after: '42' };
  const fixed = await call({ action: 'check', edits: [edit] });
  expect(fixed.ok, fixed.error).toBe(true);
  expect(snapshot().state).toMatchObject({ step: 2, version: 2, status: 'ready' });
  expect((await call({ action: 'run' })).output).toBe(42);
  expect(snapshot().state).toMatchObject({ step: 3, version: 2, status: 'completed' });
  expect((await call({ source: 'return 2' })).output).toBe(2);
  const revision = head();
  expect(await read('scripts/001-collect.ts')).toBe('const n:number=42; return n');
  expect(await read('main.ts', 1)).toBe(source);
  expect(JSON.parse(await read('.zf/executions/3.json'))).toMatchObject({
    output: 42,
    version: 2,
    ok: true,
  });
  const list = await call({ action: 'list' });
  expect(JSON.parse(list.text)).toMatchObject({
    entry: 'scripts/002-script.ts',
    scriptCount: 2,
    scripts: [{ version: 1 }, { file: 'scripts/001-collect.ts', version: 2 }],
  });
  expect(await read('.zf/manifest.json')).toBe(list.text);
  expect(
    JSON.parse(
      (await call({ action: 'history', file: 'scripts/001-collect.ts', before: 3, limit: 1 })).text,
    ),
  ).toMatchObject([{ step: 2, action: 'check' }]);
  expect(head()).toBe(revision);
});

test('restores a dependency snapshot without repeating effects or rolling back current data', async () => {
  const { tool, count } = counter();
  const { call, read, snapshot } = session({ tools: [tool] });
  const module = 'export const value=7';
  const main = `import {value} from '../lib/math';export async function main(){return value+await tools.count({})}`;
  const first = await call({
    name: 'first',
    files: { 'lib/math.ts': module, 'main.ts': main, 'data/x.txt': 'original' },
  });
  expect(first.output, first.error).toBe(8);
  expect(await read('.zf/traces/1.json')).toContain('count');
  const second = await call({
    name: 'second',
    files: {
      'lib/math.ts': 'export const other=1',
      'main.ts': `export async function main(){store('k',3);store('data/x.txt','new');store('artifacts/out.md','result');return 2}`,
    },
  });
  expect(second.output, second.error).toBe(2);
  expect(await read('lib/math.ts', 1)).toBe(module);
  const restored = await call({ action: 'restore', file: 'scripts/001-first.ts' });
  expect(restored.ok, restored.error).toBe(true);
  expect(snapshot()).toMatchObject({
    entry: 'scripts/001-first.ts',
    store: { k: 3 },
    trace: { restoredFrom: 1 },
    state: { step: 3, status: 'draft', version: 2 },
  });
  expect(await read('lib/math.ts')).toBe(module);
  expect(await read('data/x.txt')).toBe('new');
  expect(await read('artifacts/out.md')).toBe('result');
  expect(count()).toBe(1);
  expect((await call({ action: 'run' })).output).toBe(9);
  await call({ action: 'restore', step: 1 });
  expect(snapshot().state?.version).toBe(3);
  expect(count()).toBe(2);
  await call({ source: 'return load("data/x.txt")' });
  expect(snapshot()).toMatchObject({ entry: 'scripts/003-script.ts', trace: { output: 'new' } });
});

test('excludes invalid experiments and tests from the running program but checks all shared files', async () => {
  const { call, snapshot } = session();
  expect((await call({ source: 'return missing()' })).ok).toBe(false);
  const saved = await call({
    files: {
      'tests/bad.test.ts': 'export const test=()=>bad()',
      'types/bad.ts': 'const bad:number=false',
    },
  });
  expect(saved.ok, saved.error).toBe(true);
  const invalid = await call({ source: 'return 1' });
  expect(invalid.error).toContain('types/bad.ts');
  expect(invalid.error).not.toContain('tests/bad.test.ts');
  expect(invalid.error).not.toContain('missing');
  expect((await call({ action: 'run', remove: ['types/bad.ts'] })).output).toBe(1);
  expect((await call({ action: 'test' })).error).toContain('tests/bad.test.ts');
  expect(snapshot().state?.status).toBe('completed');
  expect(
    (await call({ action: 'check', source: `import '../scripts/001-script';return 2` })).error,
  ).toContain('TS2307');
});

test('runs pure tests in a fresh VM, reports failures and discards test writes', async () => {
  const { call, read, snapshot } = session();
  const files = {
    'data/input.txt': 'hello',
    'lib/math.ts': 'export const double=(n:number)=>2*n',
    'tests/a.test.ts': `import {double} from '../lib/math';export function test(){if(double(21)!==42)throw Error('wrong');store('data/input.txt','ignore');store('scratch',1)}`,
    'tests/b.test.ts': `export async function test(){throw Error('bad evidence')}`,
  };
  const first = await call({ action: 'test', files });
  expect(first.error).toContain('bad evidence');
  expect(first.output, first.error).toMatchObject({ passed: 1, failed: 1 });
  expect(snapshot().state?.tests).toEqual({ passed: 1, failed: 1 });
  expect(await read('data/input.txt')).toBe('hello');
  expect(snapshot().store).toEqual({});
  const good = await call({ action: 'test', file: 'tests/a.test.ts' });
  expect(good.output, good.error).toMatchObject({ passed: 1, failed: 0, file: 'tests/a.test.ts' });
  await call({ source: `store('data/input.txt','other')` });
  expect(snapshot().state?.tests).toBeUndefined();
  expect(await read('.zf/executions/2.json')).toContain('tests/a.test.ts');
  expect(
    (await call({ action: 'test', files: { 'tests/missing.test.ts': 'export const value=3' } }))
      .error,
  ).toContain('test');
  expect(snapshot().state?.tests).toBeUndefined();
});

test('test scripts cannot use live tools or SDKs even in shared dependencies', async () => {
  const { tool, count } = counter();
  let live = 0;
  const { call, snapshot } = session({ tools: [tool], modules: { remote: { run: () => ++live } } });
  const result = await call({
    action: 'test',
    files: {
      'lib/io.ts': `import {remote} from 'zf:sdk';export async function fetch(){return remote.run()}`,
      'tests/io.test.ts': `import {fetch} from '../lib/io';export async function test(){await fetch()}`,
      'tests/tool.test.ts': `export async function test(){await tools.count({})}`,
    },
  });
  expect(result.output, result.error).toMatchObject({ passed: 0, failed: 2 });
  expect(result.error).toContain('cannot call live');
  expect(count()).toBe(0);
  expect(live).toBe(0);
  expect(snapshot().trace.calls).toEqual([]);
});

test('invalid text writes discard the entire transaction and the reviewer sees only source by default', async () => {
  const { call, snapshot, archive, head } = session();
  const first = await call({
    source: `store('artifacts/a.md','private report');store('data/a.json',fmt.json({n:1}));return 1`,
  });
  expect(first.output, first.error).toBe(1);
  const failed = await call({
    source: `store('artifacts/a.md','new');store('lib/bad.ts','not code')`,
  });
  expect(failed.error).toContain('Store paths');
  expect(snapshot().files['artifacts/a.md']).toBe('private report');
  const tool = createCodeRevisionTool(archive, head());
  const review = await session({ tools: [tool] }).call({
    source: `return Object.keys((await tools.code_revision({})).files)`,
  });
  expect(review.output, review.error).toEqual(['scripts/002-script.ts']);
});

test('independent cursors cannot read each other and reset starts a new lineage', async () => {
  const archive = new CodeArchive();
  const a = session({ archive });
  const b = session({ archive });
  await a.call({ name: 'private', source: 'return 7', action: 'save' });
  await b.call({ name: 'public', source: 'return 8', action: 'save' });
  expect((await b.call({ action: 'read', file: 'scripts/001-private.ts' })).ok).toBe(false);
  expect((await b.call({ action: 'restore', file: 'scripts/001-private.ts' })).ok).toBe(false);
  expect(await b.read('main.ts', 1)).toBe('return 8');
  await a.call({ reset: true });
  expect(a.snapshot().trace.parent).toBeUndefined();
  expect((await a.call({ action: 'read', file: 'scripts/001-private.ts' })).ok).toBe(false);
  expect((await a.call({ action: 'run' })).error).toContain('No active script');
});

test('reopens the previous archive format and keeps the pre-migration step readable', async () => {
  const archive = new CodeArchive();
  const source = `import {answer} from './util';return answer+Number(load('n'))`;
  const files = {
    'main.ts': source,
    'util.ts': `export {answer} from './src/helper'`,
    'src/helper.ts': 'export const answer=41',
  };
  const old = archive.save(
    { entry: 'main.ts', snippet: true, files, store: { n: 1 } },
    { toolCallId: 'old', ok: true, text: '42', calls: [] },
  );
  const { call, read, snapshot } = session({ archive }, old);
  expect(await read('.zf/manifest.toon')).toContain('scripts/001-script.ts');
  const result = await call({ action: 'run' });
  expect(result.output, result.error).toBe(42);
  expect(snapshot()).toMatchObject({ state: { step: 2 }, trace: { parent: old }, store: { n: 1 } });
  await call({ source: 'return 9', action: 'save' });
  expect(await read('main.ts', 1)).toBe(source);
  expect((await call({ action: 'restore', step: 1 })).ok).toBe(true);
  expect(archive.read(old).files).toEqual(files);
});

test('emits checking and running phases, checkpoints interrupted calls, and leaves effects alone on restore', async () => {
  const archive = new CodeArchive();
  const logic = codeCall.configure({ archive, maxCalls: 0 });
  const phases: string[] = [];
  const run = async (source: string) => {
    const actor = createActor(logic, {
      input: { name: 'codemode', toolCallId: 'test', arguments: { source } },
    });
    actor.on('code.progress', ({ phase }) => phases.push(phase));
    return toPromise(actor.start());
  };
  expect((await run('return missing')).ok).toBe(false);
  expect(phases).toEqual(['checking']);
  const failed = await run("return await api('tools')");
  expect(phases).toEqual(['checking', 'checking', 'running']);
  expect(failed.outcome).toBe('interrupted');
  const { call, snapshot } = session({ archive }, failed.revision ?? '');
  expect(snapshot().state?.status).toBe('interrupted');
  expect((await call({ action: 'restore', step: 1 })).ok).toBe(true);
  expect(snapshot().trace.calls).toEqual([]);
});

test('restoring a library-only step never reuses a reserved script number', async () => {
  const { call, read, snapshot } = session();
  await call({ files: { 'lib/const.ts': 'export const n=1' } });
  await call({ action: 'save', source: 'return 1' });
  await call({ action: 'restore', step: 1 });
  expect(JSON.parse(await read('.zf/manifest.json'))).toMatchObject({
    entry: null,
    scriptCount: 1,
  });
  expect((await call({ action: 'run' })).error).toContain('No active script');
  await call({ action: 'save', name: 'next', source: 'return 2' });
  expect(snapshot().entry).toBe('scripts/002-next.ts');
});

test('migrates nested entry imports and oversized key sets, allowing recovery without silent growth', async () => {
  const archive = new CodeArchive();
  const entry = 'src/main.ts';
  const store = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [String(i), i]));
  const long = 'a'.repeat(177) + '.ts';
  const source = `import {a} from './a';import {b} from '../shared';export async function main(){store('1',undefined);return a+b}`;
  const files = {
    [entry]: source,
    'src/a.ts': 'export const a=20',
    'shared.ts': 'export const b=22',
    [long]: 'export const n=1',
  };
  const initial = archive.save(
    { entry, snippet: false, files, store },
    { toolCallId: 'legacy', ok: true, text: '', calls: [] },
  );
  const { call, read, snapshot } = session({ archive }, initial);
  expect((await call({ action: 'list' })).ok).toBe(true);
  expect(await read(`lib/${long}`)).toBe(files[long]);
  const done = await call({ action: 'run' });
  expect(done.output, done.error).toBe(42);
  expect(Object.keys(snapshot().store)).toHaveLength(299);
  const growth = await call({ source: `store('extra',1)` });
  expect(growth.error).toContain('256 entries');
  expect(Object.keys(snapshot().store)).toHaveLength(299);
  await call({ action: 'restore', step: 1 });
  const again = await call({ action: 'run' });
  expect(again.output, again.error).toBe(42);
});

test('entry edits run alongside shared changes, format records only one correction and history requires restore', async () => {
  const { call, snapshot } = session();
  await call({ action: 'save', source: 'return  1' });
  const edit = { file: 'main.ts', before: '1', after: '2' };
  const result = await call({ action: 'format', edits: [edit] });
  expect(result.text).toContain('return 2');
  expect(snapshot().state?.version).toBe(2);
  const mixed = await call({
    edits: [{ ...edit, before: '2', after: '3' }],
    files: { 'lib/n.ts': 'export const n=1' },
  });
  expect(mixed.output, mixed.error).toBe(3);
  expect(snapshot().state?.version).toBe(3);
  await call({ source: 'return 1', action: 'save' });
  const rejected = await call({ edits: [{ ...edit, file: 'scripts/001-script.ts' }] });
  expect(rejected.error).toContain('Restore scripts/001-script.ts');
  expect(snapshot().entry).toBe('scripts/002-script.ts');
});
