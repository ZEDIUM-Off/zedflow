import {
  assertJsonSerializable,
  fakeMachine,
  MachineTestHarness,
  RequestAssembler,
  SystemPromptElement,
} from '@zf/kit';
import { agentMachine } from '@zf/zf-agent';
import { createReadOnlyTools } from '@zf/tools';
import { setup, types } from 'xstate';
import { expect, test } from 'vite-plus/test';

const researcher = agentMachine.configure({ autoStop: true, tools: createReadOnlyTools('.') });
const workflow = setup({
  schemas: { context: types<{ snapshots: number; reply: string }>() },
  actors: { researcher },
}).createMachine({
  context: { snapshots: 0, reply: '' },
  initial: 'researching',
  states: {
    researching: {
      invoke: {
        src: 'researcher',
        input: { prompt: 'Summarize changes' },
        syncSnapshot: true,
        onSnapshot: ({ context }) => ({ context: { snapshots: context.snapshots + 1 } }),
        onDone: ({ output }) => ({ target: 'done', context: { reply: output.lastReply } }),
      },
    },
    done: { type: 'final' },
  },
});

test('parent observes real configured child snapshots and completion through native invocation', async () => {
  const fake = fakeMachine(workflow, {
    children: { researcher: { real: true, fakes: { modelResponses: [{ text: 'Findings' }] } } },
  });
  const harness = new MachineTestHarness(fake.machine).start();
  await harness.waitForDone();
  expect(harness.snapshot().context).toMatchObject({ reply: 'Findings' });
  expect(harness.snapshot().context.snapshots).toBeGreaterThan(0);
  expect(fake.childFakes['researcher']?.modelCaller.calls).toHaveLength(1);
  expect(fake.childFakes['researcher']?.modelCaller.calls[0]?.request.messages).toMatchObject([
    { content: 'Summarize changes' },
  ]);
  harness.stop();
});

test('configure composes defaults and buildRequest stays outside serializable snapshots', async () => {
  const custom = new RequestAssembler([new SystemPromptElement('Custom assembly')]).assemble();
  const configured = agentMachine
    .configure({ systemPrompt: 'Base', autoStop: true, buildRequest: () => custom })
    .configure({ thinking: 'high' });
  const fake = fakeMachine(configured, { modelResponses: [{ text: 'Done' }] });
  const harness = new MachineTestHarness(fake.machine, { input: { prompt: 'Run' } }).start();
  const output = await harness.waitForDone();
  expect(output.stopReason).toBe('auto_stopped');
  expect(fake.fakes.modelCaller.calls[0]?.request).toMatchObject({
    systemPrompt: custom.systemPrompt,
    messages: custom.messages,
    tools: [{ name: 'codemode' }],
  });
  expect(fake.fakes.modelCaller.calls[0]?.thinkingLevel).toBe('high');
  expect(configured.agentConfig.systemPrompt).toBe('Base');
  assertJsonSerializable(harness.snapshot().context);
  harness.stop();
});

test('omitted and blank initial prompts stay idle even with existing user history', async () => {
  for (const input of [{}, { prompt: '  ' }]) {
    const fake = fakeMachine(agentMachine.configure({ autoStop: true }), {
      modelResponses: [{ text: 'Reply' }],
    });
    const harness = new MachineTestHarness(fake.machine, {
      input: { ...input, messages: [{ role: 'user', content: 'History', timestamp: 1 }] },
    }).start();
    expect(harness.snapshot().value).toBe('idle');
    expect(fake.fakes.modelCaller.calls).toHaveLength(0);
    harness.send({ type: 'PROMPT', text: 'Now' });
    expect(await harness.waitForDone()).toMatchObject({
      stopReason: 'auto_stopped',
      lastReply: 'Reply',
    });
    expect(fake.fakes.modelCaller.calls).toHaveLength(1);
    harness.stop();
  }
});
