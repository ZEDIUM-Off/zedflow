import {
  bindKitActors,
  createFakeKitActors,
  createToolCallActor,
  DirectToolExecutor,
  MachineTestHarness,
} from '@zf/kit';
import { agentMachine } from '@zf/zf-agent';
import { defineTool } from '@zf/tools';
import { expect, test } from 'vite-plus/test';
import { z } from 'zod';

const greet = defineTool({
  name: 'greet',
  description: 'Greet a person',
  replay: 'safe',
  input: z.object({ name: z.string().min(1) }),
  output: z.object({ greeting: z.string() }),
  run: ({ name }) => ({ greeting: `Hello ${name}` }),
  format: ({ greeting }) => greeting,
});

test('configured machine exposes real tools for external execution and sends their actual schemas to the model', async () => {
  const configured = agentMachine.configure({ tools: [greet], autoStop: true });
  expect(configured.tools).toEqual([greet]);
  const fake = createFakeKitActors({
    modelResponses: [
      { toolCalls: [{ id: 'tc-1', name: 'greet', arguments: { name: 'Ada' } }] },
      { text: 'Greeted Ada' },
    ],
  });
  const machine = bindKitActors(configured, {
    modelCall: fake.actors.modelCall,
    toolCall: createToolCallActor(new DirectToolExecutor({ tools: configured.tools })),
  });
  const harness = new MachineTestHarness(machine, { input: { prompt: 'Greet Ada' } }).start();
  const output = await harness.waitForDone();
  expect(fake.modelCaller.calls[0]?.request.tools).toEqual([
    { name: greet.name, description: greet.description, parameters: greet.inputSchema },
  ]);
  expect(fake.modelCaller.calls[1]?.request.messages).toContainEqual(
    expect.objectContaining({ role: 'toolResult', content: 'Hello Ada', isError: false }),
  );
  expect(output).toMatchObject({
    stopReason: 'auto_stopped',
    lastReply: 'Greeted Ada',
    toolCallsExecuted: 1,
    usage: { totalTokens: 30 },
  });
  harness.stop();
});

test('runtime tools override configured schemas and restrict tool-call allowlists, including an empty set', async () => {
  for (const tools of [[greet], []]) {
    const fake = createFakeKitActors({ modelResponses: [{ text: 'Done' }] });
    const harness = new MachineTestHarness(
      agentMachine.configure({ tools: [greet], autoStop: true }),
      { actors: fake.actors, input: { prompt: 'Run', tools } },
    ).start();
    await harness.waitForDone();
    expect(fake.modelCaller.calls[0]?.request.tools.map((tool) => tool.name)).toEqual(
      tools.map((tool) => tool.name),
    );
    harness.stop();
  }
});
