import { fakeMachine, MachineTestHarness } from '@zf/kit';
import type { AgentOutput } from '@zf/zf-agent';
import { agentMachine } from '@zf/zf-agent';
import { setup, types } from 'xstate';
import { expect, test } from 'vite-plus/test';

const workflow = setup({
  schemas: { context: types<{ result: AgentOutput | null }>() },
  actors: { agent: agentMachine.configure({ autoStop: true }) },
}).createMachine({
  context: { result: null },
  initial: 'running',
  states: {
    running: {
      invoke: {
        src: 'agent',
        input: { prompt: 'Run once' },
        onDone: ({ output }) => ({ target: 'done', context: { result: output } }),
      },
    },
    done: { type: 'final' },
  },
});

test('parent receives onDone with the autoStop child error for thrown and returned model failures', async () => {
  const failures = [
    () => {
      throw new Error('upstream timeout');
    },
    { stopReason: 'error' as const, errorMessage: 'upstream timeout' },
  ];
  for (const failure of failures) {
    const fake = fakeMachine(workflow, {
      children: { agent: { real: true, fakes: { modelResponses: [failure] } } },
    });
    const harness = new MachineTestHarness(fake.machine).start();
    try {
      await harness.waitForDone();
      expect(harness.snapshot().context.result).toMatchObject({
        stopReason: 'error',
        lastError: 'upstream timeout',
      });
      expect(fake.childFakes['agent']?.modelCaller.calls).toHaveLength(1);
    } finally {
      harness.stop();
    }
  }
});

test('interactive agents return to idle after a returned model error and accept a retry', async () => {
  const fake = fakeMachine(agentMachine, {
    modelResponses: [
      { stopReason: 'error', errorMessage: 'upstream timeout' },
      { text: 'Recovered' },
    ],
  });
  const harness = new MachineTestHarness(fake.machine, { input: { prompt: 'Run' } }).start();
  try {
    await harness.waitForState(
      (snapshot) => snapshot.value === 'idle' && snapshot.context.lastError === 'upstream timeout',
    );
    harness.send({ type: 'PROMPT', text: 'Retry' });
    await harness.waitForState(
      (snapshot) => snapshot.value === 'idle' && snapshot.context.lastReply === 'Recovered',
    );
    expect(harness.snapshot().context.lastError).toBeNull();
  } finally {
    harness.stop();
  }
});
