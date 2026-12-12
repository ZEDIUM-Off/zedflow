import { createCodingTools } from '@zf/tools';
import { createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { agentMachine } from '@zf/zf-agent';
import { describe, expect, test } from 'vite-plus/test';

const INITIAL_MODEL = { provider: 'fake', id: 'model-v1' };

describe('@zf/zf-agent recovery and interrupted tool flows', () => {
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
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, tools: createCodingTools('.') },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Slow prompt' }).send({ type: 'CANCEL' });
    expect(harness.snapshot().value).toBe('idle');
    harness.send({ type: 'PROMPT', text: 'Failing prompt' });
    await harness.waitForState(
      (s) => s.value === 'idle' && s.context.lastError === 'upstream timeout',
    );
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

  test('feeds interrupted tool result with partial output back to model for recovery', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: '',
          toolCalls: [
            {
              id: 'tc-1',
              name: 'codemode',
              arguments: { source: "return await tools.bash({command:'deploy'})" },
            },
          ],
        },
        { text: 'Saw interruption after step 1; verified state and finished.' },
      ],
      toolHandlers: {
        bash: () => ({
          ok: false,
          outcome: 'interrupted',
          text: 'step 1 done\nstep 2 incomplete',
          error: 'Process killed during restart',
        }),
      },
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, tools: createCodingTools('.') },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Run deploy' });
    const settled = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.turnCount === 1,
    );
    const toolMsg = fake.modelCaller.calls[1]?.request.messages.find(
      (m) => m.role === 'toolResult',
    );
    expect(toolMsg?.content).toContain('[interrupted]');
    expect(toolMsg?.content).toContain('step 1 done');
    expect(settled.context.lastReply).toContain('Saw interruption');
    harness.stop();
  });
});

describe('@zf/zf-agent compaction and mid-turn STOP flows', () => {
  test('triggers context compaction when compactionThresholdChars is exceeded', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        { text: 'Long assistant response exceeding compact budget threshold number one.' },
        { text: 'Short final answer.' },
      ],
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, compactionThresholdChars: 60 },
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

  test('STOP during active turn terminates cleanly and produces final output', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return { text: 'never finishes' };
        },
      ],
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, tools: createCodingTools('.') },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Start work' }).send({ type: 'STOP' });
    const output = await harness.waitForDone();
    expect(output).toMatchObject({ turnCount: 0, toolCallsExecuted: 0, lastReply: '' });
  });
});

describe('@zf/zf-agent mid-turn STEER flows', () => {
  test('STEER during callingModel re-runs model step inside the same turn', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { text: 'Initial draft' };
        },
        { text: 'Steered revision' },
      ],
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, tools: createCodingTools('.') },
    }).start();

    harness
      .send({ type: 'PROMPT', text: 'Write summary' })
      .send({ type: 'STEER', text: 'Be brief' });
    const settled = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.turnCount === 1,
    );
    expect(settled.context.lastReply).toBe('Steered revision');
    expect(fake.modelCaller.calls[1]?.request.messages.some((m) => m.content === 'Be brief')).toBe(
      true,
    );
    harness.stop();
  });

  test('STEER during executingTools skips remaining pending tools and returns to model', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: '',
          toolCalls: [
            {
              id: 'tc-1',
              name: 'codemode',
              arguments: { source: "return await tools.read({path:'one.ts'})" },
            },
            {
              id: 'tc-2',
              name: 'codemode',
              arguments: { source: "return await tools.read({path:'two.ts'})" },
            },
          ],
        },
        { text: 'Redirected after first tool' },
      ],
      toolHandlers: {
        read: async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
          return { text: 'file body' };
        },
      },
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, tools: createCodingTools('.') },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Read two files' });
    await harness.waitForState((s) => s.matches({ turn: 'executingTools' }));
    harness.send({ type: 'STEER', text: 'Stop after first file' });
    const settled = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.turnCount === 1,
    );
    expect(settled.context.toolCallsExecuted).toBe(1);
    expect(settled.context.lastReply).toBe('Redirected after first tool');
    harness.stop();
  });
});
