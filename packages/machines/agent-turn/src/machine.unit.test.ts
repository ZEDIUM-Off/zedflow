import { assertJsonSerializable, createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { agentTurnPackage, createAgentTurnMachine } from './machine.ts';

describe('agent-turn machine unit behavior', () => {
  test('agentTurnPackage exposes expected metadata and creates machine logic', () => {
    expect(agentTurnPackage.id).toBe('agent-turn');
    expect(agentTurnPackage.version).toBe('0.1.0');
    const logic = agentTurnPackage.createLogic(undefined);
    expect(logic.id).toBe('agent-turn');
  });

  test('stops tool loop once maxSteps is reached', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        { text: 'step 1', toolCalls: [{ id: 'tc-1', name: 'echo', arguments: { v: 1 } }] },
        { text: 'step 2', toolCalls: [{ id: 'tc-2', name: 'echo', arguments: { v: 2 } }] },
      ],
      toolHandlers: { echo: () => ({ text: 'ok' }) },
    });
    const harness = new MachineTestHarness(createAgentTurnMachine(fake.actors), {
      input: { model: { provider: 'fake', id: 'm1' }, prompt: 'loop', maxSteps: 2 },
    }).start();
    const output = await harness.waitForDone();
    expect(output).toMatchObject({ status: 'done', steps: 2, toolCallsExecuted: 1 });
  });

  test('queues STEER event during callingModel and runs a follow-up step', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 15));
          return { text: 'draft' };
        },
        { text: 'steered final' },
      ],
    });
    const harness = new MachineTestHarness(createAgentTurnMachine(fake.actors), {
      input: { model: { provider: 'fake', id: 'm1' }, prompt: 'start' },
    }).start();
    harness.send({ type: 'STEER', text: 'make it shorter' });
    const output = await harness.waitForDone();
    expect(output).toMatchObject({ status: 'done', reply: 'steered final', steps: 2 });
  });

  test('keeps snapshot context JSON-serializable after completion', async () => {
    const fake = createFakeKitActors({ modelResponses: [{ text: 'clean' }] });
    const harness = new MachineTestHarness(createAgentTurnMachine(fake.actors), {
      input: { model: { provider: 'fake', id: 'm1' }, prompt: 'ping' },
    }).start();
    await harness.waitForDone();
    assertJsonSerializable(harness.snapshot().context, 'turnSnapshotContext');
  });
});
