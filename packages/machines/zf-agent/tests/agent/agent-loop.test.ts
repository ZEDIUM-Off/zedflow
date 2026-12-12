import { createCodingTools, createReadOnlyTools } from '@zf/tools';
import { createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { agentPackage, agentMachine, parseAgentConfig } from '@zf/zf-agent';
import { describe, expect, test } from 'vite-plus/test';

const INITIAL_MODEL = { provider: 'fake', id: 'model-v1' };

describe('@zf/zf-agent Pi-loop and multi-tool flows', () => {
  test('executes full Pi loop across multi-turn conversation and preserves history', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: '',
          toolCalls: [
            {
              id: 'tc-1',
              name: 'codemode',
              arguments: { source: "return await tools.read({path:'a.ts'})" },
            },
          ],
        },
        { text: 'File a.ts exports alpha.' },
        { text: 'Earlier we read a.ts which exports alpha.' },
      ],
      toolHandlers: { read: () => ({ text: 'export const alpha = 1;' }) },
    });
    const machine = agentPackage
      .createLogic(parseAgentConfig({}))
      .provide({ actors: { modelCall: fake.actors.modelCall, codeCall: fake.actors.codeCall } });
    const harness = new MachineTestHarness(machine, {
      input: { model: INITIAL_MODEL, tools: createCodingTools('.') },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Inspect a.ts' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 1);
    harness.send({ type: 'PROMPT', text: 'What did we read?' });
    const afterSecond = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.turnCount === 2,
    );

    expect(afterSecond.context.lastReply).toBe('Earlier we read a.ts which exports alpha.');
    expect(afterSecond.context.toolCallsExecuted).toBe(1);
    expect(fake.modelCaller.calls[2]?.request.messages.length).toBeGreaterThanOrEqual(4);
    harness.stop();
  });

  test('executes multiple tool calls sequentially within a single turn', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: '',
          toolCalls: [
            {
              id: 'tc-1',
              name: 'codemode',
              arguments: { source: "return await tools.read({path:'first.ts'})" },
            },
            {
              id: 'tc-2',
              name: 'codemode',
              arguments: { source: "return await tools.read({path:'second.ts'})" },
            },
          ],
        },
        { text: 'Combined first and second.' },
      ],
      toolHandlers: { read: (input) => ({ text: `body:${String(input.arguments['path'])}` }) },
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, tools: createCodingTools('.') },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Read both files' });
    const settled = await harness.waitForState(
      (s) => s.value === 'idle' && s.context.turnCount === 1,
    );

    expect(settled.context.toolCallsExecuted).toBe(2);
    expect(fake.toolExecutor.calls.map((c) => c.toolCallId)).toEqual(['tc-1:1', 'tc-2:1']);
    expect(settled.context.lastReply).toBe('Combined first and second.');
    harness.stop();
  });
});

describe('@zf/zf-agent dynamic controls and RESET flows', () => {
  test('applies SET_MODEL, SET_THINKING, and SET_TOOLS between turns', async () => {
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'Reply 1' }, { text: 'Reply 2' }],
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, thinking: 'off', tools: createCodingTools('.') },
    }).start();

    harness.send({ type: 'PROMPT', text: 'Turn 1' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 1);
    harness
      .send({ type: 'SET_MODEL', model: { provider: 'fake', id: 'model-v2' } })
      .send({ type: 'SET_THINKING', thinking: 'high' })
      .send({ type: 'SET_TOOLS', tools: createReadOnlyTools('.') })
      .send({ type: 'PROMPT', text: 'Turn 2' });
    await harness.waitForState((s) => s.value === 'idle' && s.context.turnCount === 2);

    const secondCall = fake.modelCaller.calls[1];
    expect(secondCall?.modelRef).toEqual({ provider: 'fake', id: 'model-v2' });
    expect(secondCall?.thinkingLevel).toBe('high');
    expect(secondCall?.request.tools.map((t) => t.name)).toEqual(['codemode']);
    harness.stop();
  });

  test('RESET clears history and tool counters while preserving dynamic settings', async () => {
    const fake = createFakeKitActors({
      modelResponses: [{ text: 'First answer' }, { text: 'Fresh session answer' }],
    });
    const harness = new MachineTestHarness(agentMachine, {
      actors: fake.actors,
      input: { model: INITIAL_MODEL, tools: createCodingTools('.') },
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
