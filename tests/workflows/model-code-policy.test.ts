import { ModelRegistry, RegistryModelCatalog } from '@zf/ai';
import { createFakeKitActors, MachineTestHarness } from '@zf/kit';
import { agentMachine } from '@zf/machines/agent';
import { describe, expect, test } from 'vite-plus/test';

const catalog = () =>
  new RegistryModelCatalog(
    new ModelRegistry({
      includeBuiltins: false,
      globalConfig: { providers: { local: { models: [{ id: 'allowed' }, { id: 'disabled' }] } } },
    }),
    { disabled: ['local/disabled'] },
  );

const nestedInput = (operation: string, modelRef: string) => {
  if (operation === 'modelCall') {
    return { modelRef, request: { systemPrompt: '', messages: [], tools: [], provenance: [] } };
  }
  return {
    modelRef,
    prompt: 'nested',
    ...(operation === 'classifyCall' ? { labels: ['yes'] } : {}),
  };
};

describe('CodeCall model policy boundary', () => {
  for (const operation of ['modelCall', 'classifyCall', 'imageCall']) {
    test(`${operation} rejects unknown and disabled nested selection before any nested actor runs`, async () => {
      for (const modelRef of ['local/disabled', 'local/unknown']) {
        const source = `import {${operation}} from 'zf:kit'; return await ${operation}(${JSON.stringify(nestedInput(operation, modelRef))});`;
        const fake = createFakeKitActors({
          modelResponses: [
            { toolCalls: [{ id: 'nested', name: 'codemode', arguments: { source } }] },
            { text: 'rejected safely' },
          ],
          classifyResponses: [{ label: 'yes' }],
          imageResponses: [{ text: 'unexpected' }],
        });
        const harness = new MachineTestHarness(
          agentMachine.configure({
            defaultModel: 'local/allowed',
            catalog: catalog(),
            autoStop: true,
          }),
          { actors: fake.actors, input: { prompt: 'try nested' } },
        ).start();
        const result = await harness.waitForDone(15000);
        expect(result.messages.find((message) => message.role === 'toolResult')).toMatchObject({
          isError: true,
        });
        expect(result.messages.find((message) => message.role === 'toolResult')?.content).toContain(
          'Host call failed',
        );
        expect(fake.modelCaller.calls).toHaveLength(2);
        expect(fake.classifyCaller.calls).toHaveLength(0);
        expect(fake.imageCaller.calls).toHaveLength(0);
        harness.stop();
      }
    });
  }

  test('run-local restrictions cannot be broadened by invocation input or nested call parameters', async () => {
    const source = `import {classifyCall} from 'zf:kit'; return await classifyCall({modelRef:'local/disabled',prompt:'x',labels:['yes']});`;
    const fake = createFakeKitActors({
      modelResponses: [
        { toolCalls: [{ id: 'restricted', name: 'codemode', arguments: { source } }] },
        { text: 'done' },
      ],
    });
    const harness = new MachineTestHarness(
      agentMachine.configure({
        model: 'local/allowed',
        modelCatalog: { models: ['local/allowed'] },
        autoStop: true,
      }),
      { actors: fake.actors, input: { prompt: 'try', modelCatalog: { providers: ['local'] } } },
    ).start();
    expect(harness.snapshot().check({ type: 'SET_MODEL', model: 'local/disabled' }).status).toBe(
      'rejected',
    );
    const result = await harness.waitForDone(15000);
    expect(result.messages.find((m) => m.role === 'toolResult')?.content).toContain(
      'Host call failed',
    );
    expect(fake.classifyCaller.calls).toHaveLength(0);
    harness.stop();
  });

  test('host CodeCall policy is retained when machine-local CodeCall configuration is bound', async () => {
    const source = `import {imageCall} from 'zf:kit'; return await imageCall({modelRef:'local/disabled',prompt:'x'});`;
    const fake = createFakeKitActors({
      code: {
        validateModel: (ref) => {
          catalog().resolve(ref);
        },
      },
      modelResponses: [
        { toolCalls: [{ id: 'host-policy', name: 'codemode', arguments: { source } }] },
        { text: 'done' },
      ],
    });
    const harness = new MachineTestHarness(
      agentMachine.configure({ model: 'local/allowed', autoStop: true }),
      {
        actors: fake.actors,
        input: { prompt: 'try' },
      },
    ).start();
    const result = await harness.waitForDone(15000);
    expect(result.messages.find((m) => m.role === 'toolResult')?.content).toContain(
      'Host call failed',
    );
    expect(fake.imageCaller.calls).toHaveLength(0);
    harness.stop();
  });

  test('an allowed nested request still executes with a fake caller', async () => {
    const source = `import {classifyCall} from 'zf:kit'; return await classifyCall({modelRef:'local/allowed',prompt:'x',labels:['yes']});`;
    const fake = createFakeKitActors({
      modelResponses: [
        { toolCalls: [{ id: 'allowed', name: 'codemode', arguments: { source } }] },
        { text: 'done' },
      ],
      classifyResponses: [{ label: 'yes' }],
    });
    const harness = new MachineTestHarness(
      agentMachine.configure({
        model: 'local/allowed',
        catalog: catalog(),
        autoStop: true,
      }),
      { actors: fake.actors, input: { prompt: 'try' } },
    ).start();
    await harness.waitForDone(15000);
    expect(fake.classifyCaller.calls).toHaveLength(1);
    harness.stop();
  });
});

test('persisted invocation-only restrictions reach nested actors even with no definition catalog', async () => {
  const source = `import {imageCall} from 'zf:kit'; return await imageCall({modelRef:'local/other',prompt:'x'});`;
  const fake = createFakeKitActors({
    modelResponses: [
      { toolCalls: [{ id: 'input-policy', name: 'codemode', arguments: { source } }] },
      { text: 'done' },
    ],
    imageResponses: [{ text: 'must not run' }],
  });
  const harness = new MachineTestHarness(
    agentMachine.configure({ model: 'local/allowed', autoStop: true }),
    {
      actors: fake.actors,
      input: { prompt: 'try', modelCatalog: { models: ['local/allowed'] } },
    },
  ).start();
  const result = await harness.waitForDone(15000);
  expect(result.messages.find((m) => m.role === 'toolResult')?.content).toContain(
    'Host call failed',
  );
  expect(fake.imageCaller.calls).toHaveLength(0);
  harness.stop();
});
