// @ts-expect-error codeCall resolves this virtual runtime module.
import { modelCall } from 'zf:kit';
import { setup, createActor, toPromise, createAsyncLogic, types } from 'xstate';

import {
  produce,
  validate,
  verifyFinal,
  type Caller,
  type EvidenceInput,
  type EvidenceResult,
  type Context,
  type Node,
  type Verification,
} from './evidence-artifacts.ts';
const defaultCall = modelCall as Caller;

/** Five model calls. Grounding is necessary; the caller's acceptance verifier establishes correctness. */
// The native machine keeps its transitions together for inspection.
// oxlint-disable-next-line max-lines-per-function
export const runEvidenceGraph = async (
  input: EvidenceInput,
  call: Caller = defaultCall,
): Promise<EvidenceResult> => {
  validate(input);
  const generate = createAsyncLogic({
    run: async () =>
      Promise.all(
        [0, 1, 2].map((index) =>
          produce(call, input, {
            id: `generate-${index}`,
            modelRef: input.models.generate,
            parents: [],
          }),
        ),
      ),
  });
  const aggregate = createAsyncLogic<Node, readonly Node[]>({
    run: async ({ input: nodes }) =>
      produce(call, input, {
        id: 'aggregate',
        modelRef: input.models.aggregate,
        parents: [...nodes].sort((a, b) => b.score - a.score).slice(0, 2),
      }),
  });
  const refine = createAsyncLogic<Node, readonly Node[]>({
    run: async ({ input: nodes }) =>
      produce(call, input, {
        id: 'refine',
        modelRef: input.models.refine,
        parents: nodes.filter((node) => node.id === 'aggregate'),
      }),
  });
  const verify = createAsyncLogic<Verification, readonly Node[]>({
    run: async ({ input: nodes }) => verifyFinal(input, nodes),
  });
  const machine = setup({
    schemas: { context: types<Context>() },
    actors: { generate, aggregate, refine, verify },
  }).createMachine({
    context: { nodes: [], verification: { ok: false, checks: [] } },
    initial: 'generate',
    states: {
      generate: {
        invoke: {
          src: 'generate',
          onDone: ({ output }) => ({ target: 'aggregate', context: { nodes: output } }),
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
            target: 'verify',
            context: { nodes: [...context.nodes, output] },
          }),
        },
      },
      verify: {
        invoke: {
          src: 'verify',
          input: ({ context }) => context.nodes,
          onDone: ({ output }) => ({ target: 'done', context: { verification: output } }),
        },
      },
      done: {
        type: 'final',
        output: ({ context }) => ({ ...context, verified: context.verification.ok }),
      },
    },
  });
  return toPromise(createActor(machine).start());
};
