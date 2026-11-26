import { createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { agentTurnPackage, createAgentTurnMachine } from '@zf/machine-agent-turn';
import { describe, expect, test } from 'vite-plus/test';

const TEST_MODEL = { provider: 'fake', id: 'chat-1' };

describe('@zf/machine-agent-turn completion flows', () => {
  test('returns direct text response without invoking tools', async () => {
    const fake = createFakeKitActors({ modelResponses: [{ text: 'Hello from model.' }] });
    const machine = agentTurnPackage.createLogic(undefined).provide({ actors: fake.actors });
    const harness = new MachineTestHarness(machine, {
      input: { model: TEST_MODEL, prompt: 'Say hello', systemPrompt: 'Be helpful.' },
    }).start();

    const output = await harness.waitForDone();
    expect(output).toMatchObject({
      status: 'done',
      reply: 'Hello from model.',
      steps: 1,
      toolCallsExecuted: 0,
    });
    harness.assertVisited('callingModel');
    harness.assertVisited('done');
  });

  test('executes multi-step tool call loop and produces final reply', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: 'Checking file.',
          toolCalls: [{ id: 'tc-1', name: 'read', arguments: { path: 'README.md' } }],
        },
        { text: 'README says welcome.' },
      ],
      toolHandlers: {
        read: (input) => ({ text: `content:${String(input.arguments['path'])}` }),
      },
    });
    const harness = new MachineTestHarness(createAgentTurnMachine(fake.actors), {
      input: { model: TEST_MODEL, prompt: 'Read README', tools: ['coding'] },
    }).start();

    const output = await harness.waitForDone();
    expect(output).toMatchObject({
      status: 'done',
      reply: 'README says welcome.',
      steps: 2,
      toolCallsExecuted: 1,
    });
    harness.assertVisited('executingTools');
    expect(fake.toolExecutor.calls).toHaveLength(1);
  });

  test('executes multiple tool calls sequentially within one turn step', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: '',
          toolCalls: [
            { id: 'tc-a', name: 'lookup', arguments: { key: 'a' } },
            { id: 'tc-b', name: 'lookup', arguments: { key: 'b' } },
          ],
        },
        { text: 'Combined a and b.' },
      ],
      toolHandlers: {
        lookup: (input) => ({ text: `val:${String(input.arguments['key'])}` }),
      },
    });
    const harness = new MachineTestHarness(createAgentTurnMachine(fake.actors), {
      input: { model: TEST_MODEL, prompt: 'Fetch both', tools: ['lookup'] },
    }).start();

    const output = await harness.waitForDone();
    expect(output).toMatchObject({
      status: 'done',
      reply: 'Combined a and b.',
      toolCallsExecuted: 2,
    });
    expect(fake.toolExecutor.calls.map((c) => c.toolCallId)).toEqual(['tc-a', 'tc-b']);
  });
});

describe('@zf/machine-agent-turn failure and cancellation flows', () => {
  test('transitions to failed when modelCall throws', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        () => {
          throw new Error('provider rate limited');
        },
      ],
    });
    const harness = new MachineTestHarness(createAgentTurnMachine(fake.actors), {
      input: { model: TEST_MODEL, prompt: 'Trigger failure' },
    }).start();

    const output = await harness.waitForDone();
    expect(output).toMatchObject({ status: 'failed', error: 'provider rate limited', steps: 0 });
    harness.assertVisited('failed');
  });

  test('transitions to cancelled when CANCEL arrives mid-turn', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return { text: 'too late' };
        },
      ],
    });
    const harness = new MachineTestHarness(createAgentTurnMachine(fake.actors), {
      input: { model: TEST_MODEL, prompt: 'Long call' },
    }).start();

    harness.send({ type: 'CANCEL' });
    const output = await harness.waitForDone();
    expect(output).toMatchObject({ status: 'cancelled', steps: 0 });
    harness.assertVisited('cancelled');
  });
});
