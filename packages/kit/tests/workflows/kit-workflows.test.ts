import type { AgentMessage } from '@earendil-works/pi-agent-core';
import {
  CredentialBarrier,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  ModelRegistry,
} from '@zf/ai';
import { defineConfig } from '@zf/config';
import {
  ActivityCorrelator,
  type AssembledRequest,
  compactMessages,
  fakeMachine,
  modelCall,
  classifyCall,
  toolCall,
  createKitActors,
  CustomSectionElement,
  defineMachinePackage,
  fromPiAgentMessages,
  HistoryElement,
  type KitActors,
  MachineTestHarness,
  type ModelCallDelta,
  type ModelCallResult,
  type ModelToolCall,
  PiModelCaller,
  DirectToolExecutor,
  RequestAssembler,
  type RequestMessage,
  SystemPromptElement,
  type ToolCallResult,
  ToolListElement,
} from '@zf/kit';
import { defineTool } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, setup, toPromise, types } from 'xstate';
import { z } from 'zod';

interface AgentContext {
  readonly modelRef: string;
  readonly route: string;
  readonly messages: readonly RequestMessage[];
  readonly pendingCall: ModelToolCall | undefined;
  readonly provenanceCount: number;
  readonly answer: string;
}

const assembleAgentRequest = (context: AgentContext): AssembledRequest => {
  const compacted = compactMessages(context.messages, { maxTokens: 500 });
  return new RequestAssembler([
    new SystemPromptElement('You are a native XState v6 agent.', 'sys'),
    new CustomSectionElement('Route', context.route, 'route'),
    new ToolListElement(
      [
        defineTool({
          name: 'read_status',
          description: 'Reads system status',
          replay: 'safe',
          input: z.object({ svc: z.string() }),
          output: z.string(),
          run: ({ svc }) => `${svc}:green`,
        }),
      ],
      'tools',
    ),
    new HistoryElement(compacted.messages, 'history'),
  ]).assemble();
};

const handleModelDone = (context: AgentContext, output: ModelCallResult) => {
  const nextMessages: RequestMessage[] = [
    ...context.messages,
    {
      role: 'assistant',
      content: output.text,
      ...(output.toolCalls.length > 0 ? { toolCalls: output.toolCalls } : {}),
      timestamp: 2,
    },
  ];
  const firstCall = output.toolCalls[0];
  if (firstCall !== undefined) {
    return {
      target: 'runTool' as const,
      context: {
        messages: nextMessages,
        pendingCall: firstCall,
        provenanceCount: context.provenanceCount + 1,
      },
    };
  }
  return {
    target: 'done' as const,
    context: {
      messages: nextMessages,
      pendingCall: undefined,
      answer: output.text,
      provenanceCount: context.provenanceCount + 1,
    },
  };
};

const appendToolOutcome = (context: AgentContext, output: ToolCallResult) => ({
  target: 'think' as const,
  context: {
    pendingCall: undefined,
    messages: [
      ...context.messages,
      {
        role: 'toolResult' as const,
        toolCallId: output.toolCallId,
        toolName: output.name,
        content: output.ok ? output.text : (output.error ?? 'tool error'),
        isError: !output.ok,
        timestamp: 3,
      },
    ],
  },
});

const createInitialAgentContext = (input: { prompt: string; modelRef: string }): AgentContext => ({
  modelRef: input.modelRef,
  route: '',
  messages: [{ role: 'user', content: input.prompt, timestamp: 1, pinned: true }],
  pendingCall: undefined,
  provenanceCount: 0,
  answer: '',
});

const createToolCallInput = (context: AgentContext) => ({
  toolCallId: context.pendingCall?.id ?? 'missing',
  name: context.pendingCall?.name ?? 'missing',
  arguments: context.pendingCall?.arguments ?? {},
  allowlist: ['read_status'],
});

const createClassifyInput = (context: AgentContext) => ({
  modelRef: context.modelRef,
  prompt: context.messages[0]?.content ?? '',
  labels: ['research', 'direct'],
});

const buildAgenticMachine = () =>
  setup({
    schemas: {
      input: types<{ prompt: string; modelRef: string }>(),
      context: types<AgentContext>(),
      output: types<{ route: string; answer: string; provenanceCount: number }>(),
    },
    actors: { modelCall, classifyCall, toolCall },
  }).createMachine({
    id: 'agentic-router',
    context: ({ input }) => createInitialAgentContext(input),
    initial: 'classify',
    states: {
      classify: {
        invoke: {
          src: 'classifyCall',
          input: ({ context }) => createClassifyInput(context),
          onDone: ({ output }) => ({ target: 'think', context: { route: output.label } }),
        },
      },
      think: {
        invoke: {
          src: 'modelCall',
          input: ({ context }) => ({
            modelRef: context.modelRef,
            request: assembleAgentRequest(context),
          }),
          onDone: ({ context, output }) => handleModelDone(context, output),
        },
      },
      runTool: {
        invoke: {
          src: 'toolCall',
          input: ({ context }) => createToolCallInput(context),
          onDone: ({ context, output }) => appendToolOutcome(context, output),
        },
      },
      done: {
        type: 'final',
        output: ({ context }) => ({
          route: context.route,
          answer: context.answer,
          provenanceCount: context.provenanceCount,
        }),
      },
    },
  });

const buildLiveBridgeMachine = (kitActors: KitActors, request: AssembledRequest) =>
  setup({
    schemas: { context: types<{ toolOut: string; final: string }>() },
    actors: kitActors,
  }).createMachine({
    id: 'live-bridge',
    context: { toolOut: '', final: '' },
    initial: 'firstModel',
    states: {
      firstModel: {
        invoke: {
          src: 'modelCall',
          input: { modelRef: 'faux/chat-a', request },
          onDone: { target: 'runTool' },
        },
      },
      runTool: {
        invoke: {
          src: 'toolCall',
          input: { toolCallId: 'tc-9', name: 'inspect_env', arguments: { key: 'mode' } },
          onDone: ({ output }) => ({ target: 'secondModel', context: { toolOut: output.text } }),
        },
      },
      secondModel: {
        invoke: {
          src: 'modelCall',
          input: { modelRef: 'faux/chat-a', request },
          onDone: ({ output }) => ({ target: 'done', context: { final: output.text } }),
        },
      },
      done: { type: 'final', output: ({ context }) => context },
    },
  });

describe('@zf/kit end-to-end workflows', () => {
  test('executes native XState v6 machine package with request assembly, classify, model, tool, harness, and activity trace', async () => {
    const config = defineConfig({
      schema: z.object({ defaultModel: z.string().default('fake/model') }),
      defaults: { defaultModel: 'fake/model' },
    });
    const pkg = defineMachinePackage({
      id: 'agentic-router',
      version: '1.0.0',
      description: 'End-to-end agentic router package',
      config,
      createLogic: () => buildAgenticMachine(),
    });
    const deltas: ModelCallDelta[] = [];
    const resolvedConfig = config.parse({});
    const { machine: wiredMachine, fakes: fake } = fakeMachine(pkg.createLogic(resolvedConfig), {
      classifyResponses: [{ label: 'research', confidence: 0.98 }],
      modelResponses: [
        { text: '', toolCalls: [{ id: 'tc-1', name: 'read_status', arguments: { svc: 'api' } }] },
        { text: 'API status is green.' },
      ],
      toolHandlers: {
        read_status: (input) => ({ text: `${String(input.arguments['svc'])}:green` }),
      },
      onModelDelta: (delta) => deltas.push(delta),
    });
    const harness = new MachineTestHarness(wiredMachine, {
      input: { prompt: 'Check API status', modelRef: resolvedConfig.defaultModel },
      runId: 'wf-run-1',
      machineId: pkg.id,
    }).start();

    const output = await harness.waitForDone();
    expect(output).toEqual({
      route: 'research',
      answer: 'API status is green.',
      provenanceCount: 2,
    });
    harness.assertVisited('classify');
    harness.assertVisited('think');
    harness.assertVisited('runTool');
    harness.assertVisited('done');
    expect(deltas.some((d) => d.type === 'text_delta' && d.delta.includes('green'))).toBe(true);
    expect(fake.modelCaller.calls[0]?.request.provenance.map((e) => e.elementId)).toEqual([
      'sys',
      'route',
      'tools',
      'history',
    ]);
    expect(harness.correlator.toJsonl().split('\n').length).toBeGreaterThanOrEqual(4);
  });

  test('integrates PiModelCaller, DirectToolExecutor, CredentialBarrier, and ActivityCorrelator with real @zf/ai and @zf/tools', async () => {
    const faux = fauxProvider({ provider: 'faux', models: [{ id: 'chat-a' }] });
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('inspect_env', { key: 'mode' }, { id: 'tc-9' })]),
      fauxAssistantMessage([fauxText('Done using key sk-secret-abc')]),
    ]);
    const credentials = new CredentialBarrier();
    credentials.seal('faux', 'sk-secret-abc');
    const modelRegistry = new ModelRegistry({ includeBuiltins: false, providers: [faux.provider] });
    const tools = [
      defineTool({
        name: 'inspect_env',
        description: 'Inspects environment key',
        input: z.object({ key: z.string() }),
        output: z.object({ key: z.string(), value: z.string() }),
        replay: 'safe',
        run: ({ key }) => ({ key, value: 'prod-sk-secret-abc' }),
      }),
    ];
    const kitActors = createKitActors({
      modelCaller: new PiModelCaller({ registry: modelRegistry, credentials }),
      toolExecutor: new DirectToolExecutor({
        tools,
        credentials,
        allowlist: ['inspect_env'],
      }),
    });
    const priorAgentMessages: AgentMessage[] = [
      { role: 'user', content: 'Inspect mode', timestamp: 100 },
    ];
    const request = new RequestAssembler([
      new SystemPromptElement('Report inspected status.'),
      new HistoryElement(fromPiAgentMessages(priorAgentMessages)),
      new ToolListElement(tools),
    ]).assemble();
    const correlator = new ActivityCorrelator({
      runId: 'bridge-1',
      machineId: 'live-bridge',
      credentials,
    });
    const actor = createActor(buildLiveBridgeMachine(kitActors, request), {
      inspect: correlator.asInspector(),
    }).start();

    const result = await toPromise(actor);
    expect(result.toolOut).toContain('[REDACTED]');
    expect(result.final).toBe('Done using key [REDACTED]');
    expect(correlator.toJsonl()).not.toContain('sk-secret-abc');
  });
});
