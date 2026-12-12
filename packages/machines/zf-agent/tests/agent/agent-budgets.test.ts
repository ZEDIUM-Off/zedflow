import { fakeMachine, MachineTestHarness } from '@zf/kit';
import { agentMachine } from '@zf/zf-agent';
import { createReadOnlyTools } from '@zf/tools';
import { expect, test } from 'vite-plus/test';

const usage = {
  inputTokens: 7,
  outputTokens: 3,
  totalTokens: 12,
  cacheRead: 2,
  cacheWrite: 0,
  costUsd: 0.1,
};
const call = {
  id: 'tc-1',
  name: 'codemode',
  arguments: { source: "return await tools.read({path:'a.ts'})" },
};

test('enforces cumulative token and cost budgets after every model completion, before executing tools', async () => {
  for (const limit of [{ maxTokens: 24 }, { maxCostUsd: 0.2 }]) {
    const fake = fakeMachine(
      agentMachine.configure({ ...limit, tools: createReadOnlyTools('.') }),
      {
        modelResponses: [
          { text: '', toolCalls: [call], usage },
          { text: 'At budget', toolCalls: [{ ...call, id: 'tc-2' }], usage },
        ],
        toolHandlers: { read: () => ({ text: 'body' }) },
      },
    );
    const harness = new MachineTestHarness(fake.machine, { input: { prompt: 'Read' } }).start();
    const output = await harness.waitForDone();
    expect(output).toMatchObject({
      stopReason: 'budget_exceeded',
      lastReply: 'At budget',
      toolCallsExecuted: 1,
      turnCount: 1,
      usage: { inputTokens: 14, outputTokens: 6, totalTokens: 24, costUsd: 0.2 },
    });
    expect(fake.fakes.modelCaller.calls).toHaveLength(2);
    expect(fake.fakes.toolExecutor.calls).toHaveLength(1);
    harness.stop();
  }
});

test('maxTurns caps cumulative model completions including tool loops, not user turnCount', async () => {
  const fake = fakeMachine(
    agentMachine.configure({ maxTurns: 1, tools: createReadOnlyTools('.') }),
    { modelResponses: [{ toolCalls: [call] }] },
  );
  const harness = new MachineTestHarness(fake.machine, { input: { prompt: 'Loop' } }).start();
  const output = await harness.waitForDone();
  expect(output).toMatchObject({ stopReason: 'max_turns', turnCount: 1, toolCallsExecuted: 0 });
  expect(fake.fakes.toolExecutor.calls).toHaveLength(0);
  harness.stop();
});

test('usage accumulates between user turns and includes error results', async () => {
  const fake = fakeMachine(agentMachine.configure({ maxTokens: 36 }), {
    modelResponses: [
      { text: 'First', usage },
      { stopReason: 'error', errorMessage: 'retry', usage },
      { text: 'Recovered', usage },
    ],
  });
  const harness = new MachineTestHarness(fake.machine, { input: { prompt: 'First' } }).start();
  await harness.waitForState((snap) => snap.matches('idle'));
  expect(harness.snapshot().context.usage.totalTokens).toBe(12);
  harness.send({ type: 'PROMPT', text: 'Second' });
  await harness.waitForState((snap) => snap.context.lastError === 'retry');
  expect(harness.snapshot().context.usage.totalTokens).toBe(24);
  harness.send({ type: 'PROMPT', text: 'Retry' });
  expect(await harness.waitForDone()).toMatchObject({
    stopReason: 'budget_exceeded',
    usage: { totalTokens: 36 },
  });
  harness.stop();
});

test('reserves the remaining calls before launching parallel kit actors and charges delivered usage once', async () => {
  const source = `import {modelCall} from 'zf:kit';
    const ask=()=>modelCall({modelRef:'fake/nested',request:{systemPrompt:'',messages:[],tools:[],provenance:[]}});
    const settled=await Promise.allSettled([ask(),ask(),ask()]);
    return settled.map(s=>s.status==='fulfilled'?s.value.text:String(s.reason));`;
  const fake = fakeMachine(agentMachine.configure({ maxTurns: 3 }), {
    modelResponses: [
      { toolCalls: [{ ...call, arguments: { source } }], usage },
      { text: 'A', usage },
      { text: 'B', usage },
    ],
  });
  const harness = new MachineTestHarness(fake.machine, { input: { prompt: 'Gather' } }).start();
  const output = await harness.waitForDone(10000);
  expect(output.stopReason).toBe('max_turns');
  expect(output.usage.totalTokens).toBe(36);
  expect(output.messages.at(-1)?.content).toContain('Model budget exhausted');
  expect(fake.fakes.modelCaller.calls).toHaveLength(3);
  harness.stop();
});
