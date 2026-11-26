import { assertJsonSerializable, createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { agentPackage, createAgentMachine } from './machine.ts';

const TEST_MODEL = { provider: 'fake', id: 'chat-a' };

describe('agent machine unit behavior', () => {
  test('agentPackage exposes reference id "agent" and builds machine logic', () => {
    expect(agentPackage.id).toBe('agent');
    expect(agentPackage.version).toBe('0.1.0');
    const logic = agentPackage.createLogic(undefined);
    expect(logic.id).toBe('agent');
  });

  test('applies SET_MODEL, SET_THINKING, and SET_TOOLS while idle without restarting', () => {
    const harness = new MachineTestHarness(createAgentMachine(), {
      input: { model: TEST_MODEL },
    }).start();
    harness.send({ type: 'SET_MODEL', model: { provider: 'fake', id: 'chat-b' } });
    harness.send({ type: 'SET_THINKING', thinking: 'high' });
    harness.send({ type: 'SET_TOOLS', tools: ['readonly'] });
    const ctx = harness.snapshot().context;
    expect(ctx.model).toEqual({ provider: 'fake', id: 'chat-b' });
    expect(ctx.thinking).toBe('high');
    expect(ctx.tools).toEqual(['readonly']);
    harness.stop();
  });

  test('queues STEER while runningTurn and runs a follow-up turn automatically', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { text: 'First pass' };
        },
        { text: 'Second steered pass' },
      ],
    });
    const harness = new MachineTestHarness(createAgentMachine(fake.actors), {
      input: { model: TEST_MODEL },
    }).start();
    harness.send({ type: 'PROMPT', text: 'Draft solution' });
    harness.send({ type: 'STEER', text: 'Refine solution' });
    const settled = await harness.waitForState(
      (snap) => snap.value === 'idle' && snap.context.turnCount === 2,
    );
    expect(settled.context.lastReply).toBe('Second steered pass');
    harness.stop();
  });

  test('stops cleanly with final output and JSON-serializable context', async () => {
    const fake = createFakeKitActors({ modelResponses: [{ text: 'Final answer' }] });
    const harness = new MachineTestHarness(createAgentMachine(fake.actors), {
      input: { model: TEST_MODEL },
    }).start();
    harness.send({ type: 'PROMPT', text: 'Hi' });
    await harness.waitForState((snap) => snap.value === 'idle' && snap.context.turnCount === 1);
    assertJsonSerializable(harness.snapshot().context, 'agentSnapshotContext');
    harness.send({ type: 'STOP' });
    const output = await harness.waitForDone();
    expect(output).toMatchObject({ turnCount: 1, lastReply: 'Final answer' });
  });
});
