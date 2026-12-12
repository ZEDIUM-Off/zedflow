import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, test } from 'vite-plus/test';

interface Artifact {
  readonly answer: string;
  readonly evidence: readonly { source: string; quote: string }[];
}
interface Verification {
  readonly ok: boolean;
  readonly checks: readonly string[];
}
interface Input {
  readonly task: string;
  readonly sources: Record<string, string>;
  readonly models: { generate: string; aggregate: string; refine: string };
  readonly verify: (artifact: Artifact) => Verification;
}
interface Result {
  readonly verified: boolean;
  readonly verification: Verification;
  readonly nodes: readonly { id: string; parents: string[]; score: number }[];
}
interface Recipe {
  readonly runEvidenceGraph: (
    input: Input,
    call: (input: { modelRef: string }) => Promise<unknown>,
  ) => Promise<Result>;
}

const moduleUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } }).outputText).toString('base64')}`;
const loadRecipe = async (): Promise<Recipe> => {
  const base = 'skills/zf-graph-of-thoughts/recipes/';
  const helpers = moduleUrl(readFileSync(`${base}evidence-artifacts.ts`, 'utf8'));
  const source = readFileSync(`${base}evidence-graph.ts`, 'utf8')
    .replace(
      "import { modelCall } from 'zf:kit';",
      'const modelCall = () => { throw new Error("Inject caller"); };',
    )
    .replace("from 'xstate'", `from '${import.meta.resolve('xstate')}'`)
    .replace("from './evidence-artifacts.ts'", `from '${helpers}'`);
  return import(/* @vite-ignore */ moduleUrl(source)) as Promise<Recipe>;
};
const input: Input = {
  task: 'When is launch?',
  sources: { plan: 'Launch is 2026-03-01.' },
  models: { generate: 'fake/a', aggregate: 'fake/b', refine: 'fake/c' },
  verify: (artifact) => ({
    ok: artifact.answer === '2026-03-01',
    checks: ['Answer equals expected launch date'],
  }),
};
const response = (answer: string, quote = 'Launch is 2026-03-01.') => ({
  text: JSON.stringify({ answer, evidence: [{ source: 'plan', quote }] }),
  modelRef: 'fake/model',
  stopReason: 'stop',
});

describe('evidence-graph skill recipe', () => {
  test('runs five model calls across models, preserves parent edges, and invokes acceptance verification', async () => {
    const recipe = await loadRecipe();
    const calls: string[] = [];
    const result = await recipe.runEvidenceGraph(input, async ({ modelRef }) => {
      calls.push(modelRef);
      return response('2026-03-01');
    });
    expect(calls).toEqual(['fake/a', 'fake/a', 'fake/a', 'fake/b', 'fake/c']);
    expect(result.verified).toBe(true);
    expect(result.nodes[3]?.parents).toEqual(['generate-0', 'generate-1']);
    expect(result.nodes[4]?.parents).toEqual(['aggregate']);
  });

  test('does not equate exact citations with semantic correctness', async () => {
    const recipe = await loadRecipe();
    const result = await recipe.runEvidenceGraph(input, async () => response('wrong date'));
    expect(result.nodes.at(-1)?.score).toBe(1);
    expect(result.verified).toBe(false);
  });

  test('rejects fabricated evidence before invoking acceptance verification', async () => {
    const recipe = await loadRecipe();
    const result = await recipe.runEvidenceGraph(
      {
        ...input,
        verify: () => {
          throw new Error('must not run');
        },
      },
      async () => response('2026-03-01', 'fabricated'),
    );
    expect(result.verified).toBe(false);
    expect(result.verification.checks).toContain(
      'Final artifact lacks valid exact source citations',
    );
  });

  test('rejects provider failures and malformed verifier outputs', async () => {
    const recipe = await loadRecipe();
    await expect(
      recipe.runEvidenceGraph(input, async () => ({ stopReason: 'length' })),
    ).rejects.toThrow('failed');
    await expect(
      recipe.runEvidenceGraph({ ...input, verify: () => ({ ok: true, checks: [] }) }, async () =>
        response('2026-03-01'),
      ),
    ).rejects.toThrow('Verifier');
  });
});
