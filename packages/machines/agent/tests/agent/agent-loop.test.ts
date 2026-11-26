import { createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { agentPackage, createAgentMachine } from '@zf/machine-agent';
import { describe, expect, test } from 'vite-plus/test';

const INITIAL_MODEL = { provider: 'fake', id: 'model-v1' };

describe('@zf/machine-agent multi-turn and dynamic configuration flows', () => {
  test('runs multi-turn conversation with tool execution and preserves history', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        { text: '', toolCalls: [{ id: 'tc-1', name: 'read', arguments: { path: 'a.ts' } }] },
        { text: 'File a.ts exports alpha.' },
        { text: 'Earlier we read a.ts which exports alpha.' },
      ],
      toolHandlers: { read: () => ({ text: 'export const alpha = 1;' }) },
    });
    const machine = agentPackage.createLogic(undefined).provide({ actors: fake.actors });
    const harness = new MachineTestHarness(machine, { input: { model: INITIAL_MODEL } }).start();

    harness.send({ type: 'PROMPT', text: 'Inspect a.ts' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 1);
    harness.send({ type: 'PROMPT', text: 'What did we read?' });
    const afterSecond = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.turnCount === 2,
    );

    expect(afterSecond.context.lastReply).toBe('Earlier we read a.ts which exports alpha.');
    expect(fake.modelCaller.calls[2]?.request.messages.length).toBeGreaterThanOrEqual(4);
    harness.stop();
  });

  test('applies SET_MODEL, SET_THINKING, and SET_TOOLS between turns', async () => {
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'Reply 1' }, { text: 'Reply 2' }],
    });
    const harness = new MachineTestHarness(createAgentMachine(fake.actors), {
      input: { model: INITIAL_MODEL, thinking: 'off', tools: ['coding'] },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Turn 1' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 1);
    harness
      .send({ type: 'SET_MODEL', model: { provider: 'fake', id: 'model-v2' } })
      .send({ type: 'SET_THINKING', thinking: 'high' })
      .send({ type: 'SET_TOOLS', tools: ['readonly'] })
      .send({ type: 'PROMPT', text: 'Turn 2' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 2);

    const secondCall = fake.modelCaller.calls[1];
    expect(secondCall?.modelRef).toEqual({ provider: 'fake', id: 'model-v2' });
    expect(secondCall?.thinkingLevel).toBe('high');
    expect(secondCall?.request.tools.map((t) => t.name)).toEqual(['read', 'grep', 'find', 'ls']);
    harness.stop();
  });

  test('RESET clears conversation history while preserving dynamic settings', async () => {
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'First answer' }, { text: 'Fresh session answer' }],
    });
    const harness = new MachineTestHarness(createAgentMachine(fake.actors), {
      input: { model: INITIAL_MODEL },
    }).start();

    harness
      .send({ type: 'SET_MODEL', model: { provider: 'fake', id: 'custom-m' } })
      .send({ type: 'SET_THINKING', thinking: 'medium' })
      .send({ type: 'PROMPT', text: 'Old topic' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 1);
    harness.send({ type: 'RESET' }).send({ type: 'PROMPT', text: 'New topic' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 1);

    const secondCall = fake.modelCaller.calls[1];
    expect(secondCall?.modelRef).toEqual({ provider: 'fake', id: 'custom-m' });
    expect(secondCall?.thinkingLevel).toBe('medium');
    expect(secondCall?.request.messages.map((m) => m.content)).toEqual(['New topic']);
    harness.stop();
  });
});

describe('@zf/machine-agent recovery and compaction flows', () => {
  test('recovers safely to idle after CANCEL and failed turns to accept next PROMPT', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return { text: 'cancelled call' };
        },
        () => {
          throw new Error('upstream timeout');
        },
        { text: 'Recovered successfully' },
      ],
    });
    const harness = new MachineTestHarness(createAgentMachine(fake.actors), {
      input: { model: INITIAL_MODEL },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Slow prompt' }).send({ type: 'CANCEL' });
    expect(harness.snapshot().value).toBe('idle');

    harness.send({ type: 'PROMPT', text: 'Failing prompt' });
    const afterFail = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.lastError === 'upstream timeout',
    );
    expect(afterFail.context.lastError).toBe('upstream timeout');

    harness.send({ type: 'PROMPT', text: 'Try again' });
    const afterRecover = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.turnCount === 1,
    );
    expect(afterRecover.context).toMatchObject({
      lastReply: 'Recovered successfully',
      lastError: null,
    });
    harness.stop();
  });

  test('triggers context compaction when maxContextChars is exceeded', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        { text: 'Long assistant response exceeding compact budget threshold number one.' },
        { text: 'Short final answer.' },
      ],
    });
    const harness = new MachineTestHarness(createAgentMachine(fake.actors), {
      input: { model: INITIAL_MODEL, maxContextChars: 60 },
    }).start();

    harness.send({ type: 'PROMPT', text: 'First prompt with substantial character length.' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 1);
    harness.send({ type: 'PROMPT', text: 'Second prompt' });
    const afterSecond = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.turnCount === 2,
    );

    expect(afterSecond.context.messages.length).toBeLessThan(4);
    expect(afterSecond.context.messages.some((m) => m.content === 'Short final answer.')).toBe(
      true,
    );
    harness.stop();
  });
});
