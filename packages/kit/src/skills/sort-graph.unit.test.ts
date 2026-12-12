import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, test } from 'vite-plus/test';

interface CallInput {
  readonly modelRef: string;
  readonly request: { readonly messages: readonly { readonly content: string }[] };
}
interface GraphResult {
  readonly verified: boolean;
  readonly result: readonly number[] | null;
  readonly nodes: readonly {
    readonly id: string;
    readonly parents: readonly string[];
    readonly score: number;
  }[];
  readonly edges: readonly { readonly from: string; readonly to: string }[];
}
interface Recipe {
  readonly runGraph: (
    input: { values: number[]; models: { generate: string; aggregate: string; refine: string } },
    call: (input: CallInput) => Promise<unknown>,
  ) => Promise<GraphResult>;
}

const loadRecipe = async (): Promise<Recipe> => {
  const source = readFileSync('skills/zf-graph-of-thoughts/recipes/sort-graph.ts', 'utf8');
  const compiled = ts
    .transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
    })
    .outputText.replace(
      "import { modelCall } from 'zf:kit';",
      'const modelCall = () => { throw new Error("Inject test caller"); };',
    )
    .replace("from 'xstate'", `from '${import.meta.resolve('xstate')}'`);
  return import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`
  ) as Promise<Recipe>;
};

const input = {
  values: [3, 1, 3, -1],
  models: { generate: 'fake/a', aggregate: 'fake/b', refine: 'fake/c' },
};

const caller = (responses: string[], calls: CallInput[]) => async (request: CallInput) => {
  calls.push(request);
  return {
    text: responses.shift() ?? '[-1,1,3,3]',
    modelRef: request.modelRef,
    stopReason: 'stop',
    thinking: 'PRIVATE',
  };
};

describe('sort-graph skill recipe', () => {
  test('executes native v6 states, chooses each step model and recombines scored parents', async () => {
    const recipe = await loadRecipe();
    const calls: CallInput[] = [];
    const result = await recipe.runGraph(
      input,
      caller(['[3,1,3,-1]', '[-1,1,3,3]', 'invalid'], calls),
    );
    expect(calls.map((call) => call.modelRef)).toEqual([
      'fake/a',
      'fake/a',
      'fake/a',
      'fake/b',
      'fake/c',
    ]);
    expect(result.verified).toBe(true);
    expect(result.result).toEqual([-1, 1, 3, 3]);
    expect(result.nodes[3]?.parents).toEqual(['generate-1', 'generate-0']);
    expect(result.edges).toHaveLength(3);
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
  });

  test('reports failed verification for lost duplicates instead of accepting sorted text', async () => {
    const recipe = await loadRecipe();
    const result = await recipe.runGraph(
      input,
      caller(
        Array.from({ length: 5 }, () => '[-1,1,3]'),
        [],
      ),
    );
    expect(result.verified).toBe(false);
    expect(result.nodes.at(-1)?.score).toBe(-1);
  });

  test('rejects model failures and invalid input without retries', async () => {
    const recipe = await loadRecipe();
    await expect(recipe.runGraph({ ...input, values: [] }, caller([], []))).rejects.toThrow(
      'safe integers',
    );
    await expect(
      recipe.runGraph(input, async () => ({
        text: '',
        stopReason: 'error',
        errorMessage: 'offline',
      })),
    ).rejects.toThrow('offline');
  });
});
