import { bindKitActors, createFakeKitActors, codemodeSpec, MachineTestHarness } from '@zf/kit';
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

test('configured machine exposes real tools for external execution and exposes typed tools only to the TypeScript program', async () => {
  const configured = agentMachine.configure({ tools: [greet], autoStop: true });
  expect(configured.tools).toEqual([greet]);
  const fake = createFakeKitActors({
    modelResponses: [
      {
        toolCalls: [
          {
            id: 'tc-1',
            name: 'codemode',
            arguments: { source: "return (await tools.greet({name:'Ada'})).greeting" },
          },
        ],
      },
      { text: 'Greeted Ada' },
    ],
  });
  const machine = bindKitActors(configured, {
    modelCall: fake.actors.modelCall,
  });
  const harness = new MachineTestHarness(machine, { input: { prompt: 'Greet Ada' } }).start();
  const output = await harness.waitForDone();
  expect(fake.modelCaller.calls[0]?.request.tools).toEqual([codemodeSpec]);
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
    const fake = createFakeKitActors({
      modelResponses: [
        {
          toolCalls: [
            { id: 'api', name: 'codemode', arguments: { action: 'api', query: 'tools' } },
          ],
        },
        { text: 'Done' },
      ],
    });
    const harness = new MachineTestHarness(
      agentMachine.configure({ tools: [greet], autoStop: true }),
      { actors: fake.actors, input: { prompt: 'Run', tools } },
    ).start();
    await harness.waitForDone();
    expect(fake.modelCaller.calls[0]?.request.tools.map((tool) => tool.name)).toEqual(['codemode']);
    const result = fake.modelCaller.calls[1]?.request.messages.at(-1)?.content ?? '';
    expect(result.includes('greet(')).toBe(tools.length === 1);
    harness.stop();
  }
});
