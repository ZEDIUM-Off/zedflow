// @ts-expect-error codeCall resolves this virtual runtime module.
import { modelCall } from 'zf:kit';
import type { ModelCallInput, ModelCallResult } from '@zf/kit';
import { setup, createActor, toPromise, createAsyncLogic, types } from 'xstate';

interface GraphInput {
  readonly values: readonly number[];
  readonly models: {
    readonly generate: string;
    readonly aggregate: string;
    readonly refine: string;
  };
}

interface Candidate {
  readonly id: string;
  readonly parents: readonly string[];
  readonly modelRef: string;
  readonly values: readonly number[] | null;
  readonly score: number;
  readonly verified: boolean;
}

interface GraphContext {
  readonly nodes: readonly Candidate[];
}

type Caller = (input: ModelCallInput) => Promise<ModelCallResult>;
const defaultCall = modelCall as Caller;

interface GraphResult {
  readonly verified: boolean;
  readonly result: readonly number[] | null;
  readonly nodes: readonly Candidate[];
  readonly edges: readonly { readonly from: string; readonly to: string }[];
  readonly checks: readonly string[];
}

const requestFor = (
  values: readonly number[],
  parents: readonly Candidate[],
): ModelCallInput['request'] => ({
  systemPrompt:
    'Sort integers ascending. Return ONLY a JSON array, preserving every duplicate. Reconcile parent candidates when provided. Return no reasoning.',
  messages: [{ role: 'user', content: JSON.stringify({ values, parents }), timestamp: Date.now() }],
  tools: [],
  provenance: [],
});

const parseValues = (text: string): readonly number[] | null => {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) && value.every((item: unknown) => Number.isSafeInteger(item))
      ? (value as number[])
      : null;
  } catch {
    return null;
  }
};

const scoreValues = (input: readonly number[], values: readonly number[] | null): number => {
  if (!values || values.length !== input.length) {
    return -1;
  }
  const expected = [...input].sort((a, b) => a - b);
  const actual = [...values].sort((a, b) => a - b);
  if (!actual.every((value, index) => value === expected[index])) {
    return -1;
  }
  return values.filter((value, index) => value === expected[index]).length;
};

const candidate = async (
  call: Caller,
  input: GraphInput,
  spec: { id: string; modelRef: string; parents: readonly Candidate[] },
): Promise<Candidate> => {
  const result = await call({
    modelRef: spec.modelRef,
    request: requestFor(input.values, spec.parents),
    maxTokens: 1024,
    toolChoice: 'none',
  });
  if (result.errorMessage || result.stopReason !== 'stop') {
    throw new Error(`Model step ${spec.id} failed: ${result.errorMessage ?? result.stopReason}`);
  }
  const values = parseValues(result.text);
  const score = scoreValues(input.values, values);
  return {
    id: spec.id,
    parents: spec.parents.map((node) => node.id),
    modelRef: result.modelRef,
    values,
    score,
    verified: score === input.values.length,
  };
};

const validateInput = (input: GraphInput): void => {
  if (
    input.values.length === 0 ||
    input.values.length > 64 ||
    !input.values.every(Number.isSafeInteger)
  ) {
    throw new Error('Provide between 1 and 64 safe integers');
  }
  if (Object.values(input.models).some((ref) => ref.trim().length === 0)) {
    throw new Error('Choose a model reference for every step');
  }
};

/** Five calls; no retries. Model errors reject; invalid candidate JSON receives score -1. */
// The native machine keeps its transitions together for inspection.
// oxlint-disable-next-line max-lines-per-function
export const runGraph = async (
  input: GraphInput,
  call: Caller = defaultCall,
): Promise<GraphResult> => {
  validateInput(input);
  const generate = createAsyncLogic({
    run: async () =>
      Promise.all(
        [0, 1, 2].map((index) =>
          candidate(call, input, {
            id: `generate-${index}`,
            modelRef: input.models.generate,
            parents: [],
          }),
        ),
      ),
  });
  const aggregate = createAsyncLogic<Candidate, readonly Candidate[]>({
    run: async ({ input: nodes }) =>
      candidate(call, input, {
        id: 'aggregate',
        modelRef: input.models.aggregate,
        parents: [...nodes].sort((a, b) => b.score - a.score).slice(0, 2),
      }),
  });
  const refine = createAsyncLogic<Candidate, readonly Candidate[]>({
    run: async ({ input: nodes }) =>
      candidate(call, input, {
        id: 'refine',
        modelRef: input.models.refine,
        parents: nodes.filter((node) => node.id === 'aggregate'),
      }),
  });
  const machine = setup({
    schemas: { context: types<GraphContext>() },
    actors: { generate, aggregate, refine },
  }).createMachine({
    context: { nodes: [] },
    initial: 'generate',
    states: {
      generate: {
        invoke: {
          src: 'generate',
          onDone: ({ output }) => ({
            target: 'aggregate',
            context: { nodes: output },
          }),
        },
      },
      aggregate: {
        invoke: {
          src: 'aggregate',
          input: ({ context }) => context.nodes,
          onDone: ({ context, output }) => ({
            target: 'refine',
            context: { nodes: [...context.nodes, output] },
          }),
        },
      },
      refine: {
        invoke: {
          src: 'refine',
          input: ({ context }) => context.nodes,
          onDone: ({ context, output }) => ({
            target: 'done',
            context: { nodes: [...context.nodes, output] },
          }),
        },
      },
      done: {
        type: 'final',
        output: ({ context }) => ({
          verified: context.nodes.at(-1)?.verified === true,
          result: context.nodes.at(-1)?.values ?? null,
          nodes: context.nodes,
          edges: context.nodes.flatMap((node) =>
            node.parents.map((parent) => ({ from: parent, to: node.id })),
          ),
          checks: ['ascending order', 'input multiset preserved'],
        }),
      },
    },
  });
  return toPromise(createActor(machine).start());
};
