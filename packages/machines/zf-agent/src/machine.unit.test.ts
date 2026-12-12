import { createCodingTools } from '@zf/tools';
import { createReadOnlyTools } from '@zf/tools';
import { assertJsonSerializable, createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { agentPackage, agentMachine } from './machine.ts';
import { parseAgentConfig } from './config.ts';

const TEST_MODEL = { provider: 'fake', id: 'chat-a' };

describe('agent machine structure and dynamic controls', () => {
  test('agentPackage exposes id "agent" and hierarchical turn states', () => {
    expect(agentPackage.id).toBe('agent');
    expect(agentPackage.version).toBe('0.1.0');
    const logic = agentPackage.createLogic(parseAgentConfig({}));
    expect(logic.id).toBe('agent');
    const states = Object.keys(logic.config.states ?? {});
    expect(states).toEqual(['starting', 'idle', 'turn', 'compacting', 'stopped']);
  });

  test('applies SET_MODEL, SET_THINKING, and SET_TOOLS while idle without restarting', () => {
    const harness = new MachineTestHarness(agentMachine, {
      input: { model: TEST_MODEL, tools: createCodingTools('.') },
    }).start();
    harness.send({ type: 'SET_MODEL', model: { provider: 'fake', id: 'chat-b' } });
    harness.send({ type: 'SET_THINKING', thinking: 'high' });
    harness.send({ type: 'SET_TOOLS', tools: createReadOnlyTools('.') });
    const ctx = harness.snapshot().context;
    expect(ctx.model).toEqual({ provider: 'fake', id: 'chat-b' });
    expect(ctx.thinking).toBe('high');
    expect(ctx.toolSpecs.map((tool) => tool.name)).toEqual(['read', 'grep', 'find', 'ls']);
    harness.stop();
  });

  test('rejects STEER and CANCEL while idle with typed agent.idle reason', () => {
    const harness = new MachineTestHarness(agentMachine, {
      input: { model: TEST_MODEL, tools: createCodingTools('.') },
    }).start();

    expect(harness.snapshot().check({ type: 'STEER', text: 'too early' })).toEqual({
      status: 'rejected',
      rejections: [{ source: 'agent.idle', reasons: [{ type: 'agent.idle' }] }],
    });
    expect(harness.snapshot().check({ type: 'CANCEL' })).toEqual({
      status: 'rejected',
      rejections: [{ source: 'agent.idle', reasons: [{ type: 'agent.idle' }] }],
    });
    harness.send({ type: 'STEER', text: 'too early' });
    expect(harness.unhandledEvents).toHaveLength(0);
    harness.stop();
  });

  test('rejects PROMPT and RESET while in turn with typed agent.busy reason', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { text: 'Done' };
        },
      ],
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: TEST_MODEL, tools: createCodingTools('.') },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Start turn' });
    expect(harness.snapshot().check({ type: 'PROMPT', text: 'overlap' })).toEqual({
      status: 'rejected',
      rejections: [{ source: 'agent.turn', reasons: [{ type: 'agent.busy' }] }],
    });
    expect(harness.snapshot().check({ type: 'RESET' })).toEqual({
      status: 'rejected',
      rejections: [{ source: 'agent.turn', reasons: [{ type: 'agent.busy' }] }],
    });
    harness.send({ type: 'PROMPT', text: 'overlap' });
    expect(harness.unhandledEvents).toHaveLength(0);

    const settled = await harness.waitForState(
      (snap) => snap.value === 'idle' && snap.context.turnCount === 1,
    );
    expect(settled.context.lastReply).toBe('Done');
    harness.stop();
  });
});

describe('agent machine Pi-loop steering and stopping', () => {
  test('handles STEER during callingModel within the same turn', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { text: 'First pass' };
        },
        { text: 'Second steered pass' },
      ],
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: TEST_MODEL, tools: createCodingTools('.') },
    }).start();
    harness.send({ type: 'PROMPT', text: 'Draft solution' });
    harness.send({ type: 'STEER', text: 'Refine solution' });
    const settled = await harness.waitForState(
      (snap) => snap.value === 'idle' && snap.context.turnCount === 1,
    );
    expect(settled.context.lastReply).toBe('Second steered pass');
    expect(fake.modelCaller.calls).toHaveLength(2);
    harness.stop();
  });
});
describe('Steering code executions', () => {
  test('handles Pi-style STEER between tool calls by dropping remaining tools', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: '',
          toolCalls: [
            {
              id: 'tc-1',
              name: 'codemode',
              arguments: { source: "return await tools.read({path:'a.ts'})" },
            },
            {
              id: 'tc-2',
              name: 'codemode',
              arguments: { source: "return await tools.read({path:'b.ts'})" },
            },
          ],
        },
        { text: 'Steered after first tool' },
      ],
      toolHandlers: {
        read: async (input) => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { text: `content:${String(input.arguments['path'])}` };
        },
      },
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: TEST_MODEL, tools: createCodingTools('.') },
    }).start();
    harness.send({ type: 'PROMPT', text: 'Read two files' });
    await harness.waitForState((snap) => snap.matches({ turn: 'executingTools' }));
    harness.send({ type: 'STEER', text: 'Skip b.ts and answer now' });
    const settled = await harness.waitForState(
      (snap) => snap.value === 'idle' && snap.context.turnCount === 1,
    );
    expect(settled.context.toolCallsExecuted).toBe(1);
    expect(settled.context.lastReply).toBe('Steered after first tool');
    harness.stop();
  });

  test('stops cleanly with final output including toolCallsExecuted', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: '',
          toolCalls: [
            {
              id: 'tc-1',
              name: 'codemode',
              arguments: { source: "return await tools.read({path:'a.ts'})" },
            },
          ],
        },
        { text: 'Final answer' },
      ],
      toolHandlers: { read: () => ({ text: 'ok' }) },
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: TEST_MODEL, tools: createCodingTools('.') },
    }).start();
    harness.send({ type: 'PROMPT', text: 'Hi' });
    await harness.waitForState((snap) => snap.value === 'idle' && snap.context.turnCount === 1);
    assertJsonSerializable(harness.snapshot().context, 'agentSnapshotContext');
    harness.send({ type: 'STOP' });
    const output = await harness.waitForDone();
    expect(output).toMatchObject({ turnCount: 1, lastReply: 'Final answer', toolCallsExecuted: 1 });
  });
});

test('configure validates every layer, leaves defaults unchanged, and binds only the two required actors', () => {
  expect(() => agentMachine.configure({ maxTokens: 0 })).toThrow();
  const configured = agentMachine.configure({ maxTurns: 3 }).configure({ autoStop: true });
  expect(configured.agentConfig).toMatchObject({ maxTurns: 3, autoStop: true });
  expect(agentMachine.agentConfig).toMatchObject({ maxTurns: 12, autoStop: false });
  expect(Object.keys(configured.sources.actors)).toEqual(['modelCall', 'codeCall']);
  expect(agentPackage.config?.parse({ maxTurns: 3 })).toMatchObject({ maxTurns: 3 });
});
