import { mkdtemp, rm, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  codeCall,
  CodeArchive,
  createCodeRevisionTool,
  createFakeKitActors,
  loadSkills,
  type CodeCallOptions,
  type CodeCallResult,
} from '@zf/kit';
import { createBashTool, defineTool } from '@zf/tools';
import { createActor, toPromise, createMachine, setup } from 'xstate';
import { test, expect } from 'vite-plus/test';
import { z } from 'zod';

const execute = (
  options: CodeCallOptions,
  args: Record<string, unknown>,
  revision?: string | null,
): Promise<CodeCallResult> => {
  const logic = codeCall.configure(options);
  return toPromise(
    createActor(logic, {
      input: {
        name: 'codemode',
        toolCallId: 'test',
        arguments: args,
        ...(revision ? { revision } : {}),
      },
    }).start(),
  );
};

const requireRevision = (result: CodeCallResult) => {
  if (!result.revision) {
    throw new Error(result.error ?? 'Expected revision');
  }
  return result.revision;
};

test('all files must pass before effects; inspect and repair an unused module without re-sending the entry', async () => {
  let calls = 0;
  const count = defineTool({
    name: 'count',
    replay: 'unsafe',
    description: 'Counter',
    input: z.object({}),
    output: z.number(),
    run: () => ++calls,
  });
  const archive = new CodeArchive();
  const options = { tools: [count], archive };
  const files = {
    'main.ts': `export async function main(){return await tools.count({})}`,
    'unused.ts': `const bad:number='not a number'`,
  };
  const error = await execute(options, { files });
  expect(error.error).toContain('unused.ts:1:7 TS2322');
  const info = await execute(
    options,
    { action: 'inspect', file: 'unused.ts', line: 1, column: 8 },
    error.revision,
  );
  expect(info.text).toContain('bad: number');
  const edit = { file: 'unused.ts', before: "'not a number'", after: '42' };
  const conflict = await execute(options, { edits: [edit, edit] }, info.revision);
  expect(conflict.ok).toBe(false);
  expect(archive.read(requireRevision(conflict)).files).toEqual({
    'scripts/001-script.ts': files['main.ts'],
    'lib/unused.ts': files['unused.ts'],
  });
  const checked = await execute(options, { edits: [edit], action: 'check' }, info.revision);
  expect(checked.ok, checked.error).toBe(true);
  const lint = await execute(options, { action: 'lint' }, checked.revision);
  expect(lint.error).toContain('TS6133');
  expect(calls).toBe(0);
  const result = await execute(options, {}, checked.revision);
  expect(result.output, result.error).toBe(1);
  expect(calls).toBe(1);
});

test('retains content-addressed sources, committed data and traces for a separate engineering agent', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.artifacts/revisions-'));
  try {
    const archive = new CodeArchive(dir);
    const first = await execute({ archive }, { source: "store('n',21);return 1" });
    const prior = (await readdir(dir)).length;
    await execute({ archive }, { action: 'list' }, first.revision);
    expect(await readdir(dir)).toHaveLength(prior);
    const next = await execute(
      { archive: new CodeArchive(dir) },
      { source: "return Number(load('n'))*2" },
      first.revision,
    );
    expect(next.output, next.error).toBe(42);
    const reader = createCodeRevisionTool(archive, requireRevision(next));
    const review = await execute(
      { tools: [reader] },
      {
        source: `const r=await tools.code_revision({back:1});return [r.files[r.entry],r.trace.ok,Object.keys(r)]`,
      },
    );
    expect(review.output, review.error).toEqual([
      "store('n',21);return 1",
      true,
      ['entry', 'snippet', 'files', 'trace'],
    ]);
    const empty = await execute({ archive }, { action: 'list' });
    expect(JSON.parse(empty.text)).toMatchObject({ files: [], keys: [] });
    expect((await execute({ archive }, { source: "return load('n')??'fresh'" })).output).toBe(
      'fresh',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('recovers missing archives explicitly and never accepts a revision from a model', async () => {
  const missing = 'b'.repeat(64);
  const error = await execute({}, { source: 'return 1' }, missing);
  expect(error.error).toContain('reset: true');
  expect(error.revision).toBeNull();
  expect((await execute({}, { source: 'return 1', reset: true }, missing)).output).toBe(1);
  expect((await execute({}, { revision: missing, source: 'return 1' })).ok).toBe(false);
  expect((await execute({}, { source: 'return 1', entry: '../escape.ts' })).ok).toBe(false);
});

test('typed Bash, Zod, CSV, TOON and TS formatting share a disposable VM', async () => {
  const options = { tools: [createBashTool('.')], archive: new CodeArchive() };
  const source = `import {z} from 'zod';
    await api('tools');
    const r=await tools.bash({command:'printf ok; exit 7'});
    const rows=parse.csv('name,number\\nAda,42');
    return [z.string().parse(r.output),r.exit_code,parse.toon(fmt.toon(rows)),parse.tsv(fmt.tsv(rows))];`;
  const formatted = await execute(options, { source, action: 'format' });
  expect(formatted.text).toContain('const r =');
  const result = await execute(options, {}, formatted.revision);
  const rows = [{ name: 'Ada', number: '42' }];
  expect(result.output, result.error).toEqual(['ok', 7, rows, rows]);
  const calls = options.archive.read(requireRevision(result)).trace.calls;
  expect(calls.map((c) => c.name)).toEqual(['api', 'bash']);
});

test('executes native delayed transitions, registered machines and rejects nested codeCall', async () => {
  const leaf = createMachine({
    initial: 'done',
    states: { done: { type: 'final', output: () => 7 } },
  });
  const source = `import {createMachine,createActor,toPromise} from 'xstate';
    import {leaf} from 'zf:machines';
    const m=createMachine({initial:'start',states:{start:{after:{2:{target:'done'}}},done:{type:'final',output:()=>42}}});
    return [await toPromise(createActor(m).start()),await leaf({})];`;
  const result = await execute({ machines: { leaf } }, { source });
  expect(result.output, result.error).toEqual([42, 7]);
  const nested = setup({ actors: { another: codeCall } }).createMachine({});
  expect((await execute({ machines: { nested } }, { source: 'return 1' })).error).toContain(
    'recursively',
  );
});

const resource = (file: string) => ({
  file,
  skill: 'zf-graph-of-thoughts',
  path: `recipes/${file}`,
});
const models = "{generate:'fake/a',aggregate:'fake/b',refine:'fake/c'}";

test('runs the shipped native sorting graph via configured resources with parallel generation and a verifiable result', async () => {
  let active = 0;
  let peak = 0;
  const respond = async () => {
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 30));
    active--;
    return { text: '[-1,3,3]' };
  };
  const { actors, modelCaller } = createFakeKitActors({
    modelResponses: Array.from({ length: 5 }, () => respond),
  });
  const archive = new CodeArchive();
  const result = await execute(
    { archive, actors, skills: loadSkills(['skills']) },
    {
      resources: [{ ...resource('sort-graph.ts'), file: 'machines/sort-graph.ts' }],
      files: {
        'main.ts': `import {runGraph} from '../machines/sort-graph.ts'; export async function main(){return runGraph({values:[3,-1,3],models:${models}});}`,
      },
    },
  );
  expect(result.output, result.error).toMatchObject({ verified: true, result: [-1, 3, 3] });
  expect(peak).toBe(3);
  expect(modelCaller.calls.map((c) => c.modelRef)).toEqual([
    'fake/a',
    'fake/a',
    'fake/a',
    'fake/b',
    'fake/c',
  ]);
  expect(result.usage).toHaveLength(5);
  expect(archive.read(requireRevision(result)).trace.calls.map((c) => c.name)).toEqual(
    Array(5).fill('modelCall'),
  );
});

test('grounded artifacts cannot override a failing acceptance check in the evidence graph', async () => {
  const response = {
    text: JSON.stringify({
      answer: 'wrong',
      evidence: [{ source: 'plan', quote: 'Launch on Tuesday.' }],
    }),
  };
  const { actors } = createFakeKitActors({
    modelResponses: Array.from({ length: 5 }, () => response),
  });
  const result = await execute(
    { actors, skills: loadSkills(['skills']) },
    {
      resources: ['evidence-graph.ts', 'evidence-artifacts.ts'].map(resource),
      files: {
        'main.ts': `import {runEvidenceGraph} from './evidence-graph.ts'; export async function main(){return runEvidenceGraph({task:'When?',sources:{plan:'Launch on Tuesday.'},models:${models},verify:a=>({ok:a.answer==='Tuesday',checks:['date']})});}`,
      },
    },
  );
  expect(result.output, result.error).toMatchObject({ verified: false });
});

test('loads skill bodies and their resources on demand without offering a second tool interface', async () => {
  const skills = loadSkills(['skills']);
  const source = `const files=await skills.list('zf-codecall');
    return [(await docs.read('../product/terms/run/TERM.md','domains/agents/DOMAIN.md')).includes('# Run') && files.includes('SKILL.md'),(await skills.read('zf-agent')).includes('# Zedflow agent'),(await docs.read('../../docs/domains/agents/runtime.md')).includes('modelCall')];`;
  const blocked = await execute({ skills: [] }, { source: `return docs.read('index.md')` });
  expect(blocked.error).toContain('docs');
  const result = await execute({ skills }, { source });
  expect(result.output, result.error).toEqual([true, true, true]);
  const { actors } = createFakeKitActors();
  const invalid = await execute(
    { actors },
    { source: `import {toolCall,codeCall} from 'zf:kit';return [toolCall,codeCall]` },
  );
  expect(invalid.error).toContain("'toolCall'");
  expect(invalid.error).toContain("'codeCall'");
});

test('script failures retain code for targeted repair but never publish failed store writes or provider thinking', async () => {
  const archive = new CodeArchive();
  const { actors } = createFakeKitActors({
    modelResponses: [{ text: 'public', thinking: 'private-marker' }],
  });
  const failure = await execute({ archive }, { source: "store('n',21);throw Error('wrong item')" });
  expect(failure.error).toContain('wrong item');
  const after = `import {modelCall} from 'zf:kit';const answer=await modelCall({modelRef:'fake/m',request:{systemPrompt:'',messages:[],tools:[],provenance:[]}});return [load('n')??'empty',answer.text,'thinking' in answer]`;
  const result = await execute(
    { actors, archive },
    { edits: [{ file: 'main.ts', before: "store('n',21);throw Error('wrong item')", after }] },
    failure.revision,
  );
  expect(result.output, result.error).toEqual(['empty', 'public', false]);
});
