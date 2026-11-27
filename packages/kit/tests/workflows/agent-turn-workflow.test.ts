import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, ModelRegistry } from '@zf/ai';
import {
  type AgentTurnOutput,
  createAgentTurnLogic,
  createFakeKitActors,
  createKitActors,
  createKitEffectPolicyResolver,
  type KitActors,
  MachineTestHarness,
  PiModelCaller,
  RegistryToolExecutor,
  type RequestToolSpec,
  type ToolCallResult,
} from '@zf/kit';
import { defineTool, ToolRegistry } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { type AnyActor, createActor, setup, toPromise, types } from 'xstate';
import { z } from 'zod';

const buildParentTurnMachine = (kitActors: KitActors, toolSpecs: readonly RequestToolSpec[]) =>
  setup({
    schemas: {
      input: types<{ readonly prompt: string }>(),
      context: types<{ readonly prompt: string; readonly turnOutput: AgentTurnOutput | null }>(),
      output: types<{ readonly reply: string; readonly steps: number }>(),
    },
    actors: { turn: createAgentTurnLogic(kitActors) },
  }).createMachine({
    id: 'parent-with-turn',
    context: ({ input }) => ({ prompt: input.prompt, turnOutput: null }),
    initial: 'runningTurn',
    states: {
      runningTurn: {
        invoke: {
          src: 'turn',
          input: ({ context }) => ({
            modelRef: 'faux/turn-model',
            systemPrompt: 'Report metrics concisely.',
            messages: [{ role: 'user', content: context.prompt, timestamp: 1 }],
            tools: toolSpecs,
          }),
          onDone: ({ output }) => ({ target: 'done', context: { turnOutput: output } }),
        },
      },
      done: {
        type: 'final',
        output: ({ context }) => ({
          reply: context.turnOutput?.status === 'done' ? context.turnOutput.reply : '',
          steps: context.turnOutput?.steps ?? 0,
        }),
      },
    },
  });

const buildInterruptedDeploymentResult = (registry: ToolRegistry): ToolCallResult => {
  const resolver = createKitEffectPolicyResolver(registry);
  const toolActor = createActor(createFakeKitActors().actors.toolCall, {
    input: { toolCallId: 'tc-dep', name: 'deploy_release', arguments: { env: 'prod' } },
  });
  const policy = resolver(toolActor);
  expect(policy?.policy).toBe('unsafe');
  return policy?.formatInterrupted?.({
    actor: toolActor,
    effectKey: 'eff-deploy',
    reason: 'interrupted',
    attempts: 1,
    partialOutput: 'pushed image sha256:abc',
  }) as ToolCallResult;
};

describe('@zf/kit composable agentTurn & durable effect policy workflows', () => {
  test('composes createAgentTurnLogic inside a custom parent workflow with real tools, memo, and policy resolution', async () => {
    const faux = fauxProvider({ provider: 'faux', models: [{ id: 'turn-model' }] });
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('fetch_metric', { metric: 'cpu' }, { id: 'tc-cpu' })]),
      fauxAssistantMessage([fauxText('CPU usage is 42%.')]),
    ]);
    const modelRegistry = new ModelRegistry({ includeBuiltins: false, providers: [faux.provider] });
    const toolRegistry = new ToolRegistry();
    const metricTool = defineTool({
      name: 'fetch_metric',
      description: 'Reads a system metric',
      schema: z.object({ metric: z.string() }),
      replay: 'safe',
      run: async ({ metric }, ctx) => {
        ctx.output(`reading:${metric}`);
        const value = await ctx.memo('sample', () => '42%');
        return { metric, value };
      },
    });
    toolRegistry.register(metricTool, 'project');
    const kitActors = createKitActors({
      modelCaller: new PiModelCaller({ registry: modelRegistry }),
      toolExecutor: new RegistryToolExecutor({ registry: toolRegistry }),
    });
    const resolver = createKitEffectPolicyResolver(toolRegistry);
    const resolvedPolicies: string[] = [];
    const parentMachine = buildParentTurnMachine(kitActors, [
      {
        name: metricTool.name,
        description: metricTool.description,
        parameters: metricTool.parameters,
      },
    ]);

    const actor = createActor(parentMachine, {
      input: { prompt: 'Check CPU' },
      inspect: (event) => {
        if (event.type === '@xstate.actor') {
          const policy = resolver(event.actorRef as unknown as AnyActor);
          if (policy !== undefined) {
            resolvedPolicies.push(policy.policy);
          }
        }
      },
    }).start();

    const output = await toPromise(actor);
    expect(output).toEqual({ reply: 'CPU usage is 42%.', steps: 2 });
    expect(resolvedPolicies).toEqual(['safe', 'safe', 'safe']);
  });

  test('recovers in createAgentTurnLogic when an interrupted tool result is formatted by createKitEffectPolicyResolver', async () => {
    const toolRegistry = new ToolRegistry();
    toolRegistry.register(
      defineTool({
        name: 'deploy_release',
        description: 'Deploys a release',
        schema: z.object({ env: z.string() }),
        replay: 'unsafe',
        run: () => 'ok',
      }),
      'project',
    );
    const interrupted = buildInterruptedDeploymentResult(toolRegistry);
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: '',
          toolCalls: [{ id: 'tc-dep', name: 'deploy_release', arguments: { env: 'prod' } }],
        },
        { text: 'Interrupted after image push; verify rollout before retrying.' },
      ],
      toolHandlers: {
        deploy_release: () => ({
          ok: interrupted.ok,
          outcome: interrupted.outcome,
          text: interrupted.text,
          ...(interrupted.error !== undefined ? { error: interrupted.error } : {}),
        }),
      },
    });
    const harness = new MachineTestHarness(createAgentTurnLogic(fake.actors), {
      input: {
        modelRef: 'fake/model',
        messages: [{ role: 'user', content: 'Deploy to prod', timestamp: 1 }],
      },
    }).start();

    const output = await harness.waitForDone();
    expect(output.status).toBe('done');
    if (output.status === 'done') {
      expect(output.reply).toContain('verify rollout');
      expect(output.toolCallsExecuted).toBe(1);
    }
    harness.assertVisited('callingModel');
    harness.assertVisited('executingTools');
    harness.assertVisited('done');
  });
});
