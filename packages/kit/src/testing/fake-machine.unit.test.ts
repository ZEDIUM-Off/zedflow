import { describe, expect, test } from 'vite-plus/test';
import { createActor, createAsyncLogic, setup, toPromise, types } from 'xstate';
import { classifyCall, modelCall } from '../paradigm/bind-kit-actors.ts';
import { RequestAssembler } from '../request/assemble.ts';
import { fakeMachine } from './fake-machine.ts';

const leaf = setup({ actors: { classifyCall } }).createMachine({
  initial: 'calling',
  states: {
    calling: {
      invoke: {
        src: 'classifyCall',
        input: { modelRef: 'fake/classify', prompt: 'route?', labels: ['yes', 'no'] },
        onDone: { target: 'done' },
      },
    },
    done: { type: 'final', output: 'real child' },
  },
});
const child = setup({ actors: { leaf } }).createMachine({
  initial: 'running',
  states: {
    running: { invoke: { src: 'leaf', onDone: { target: 'done' } } },
    done: { type: 'final', output: 'real child' },
  },
});
const parent = setup({
  actors: { worker: child, modelCall },
  schemas: { context: types<{ childOutput: string; text: string }>() },
}).createMachine({
  context: { childOutput: '', text: '' },
  initial: 'working',
  states: {
    working: {
      invoke: {
        src: 'worker',
        onDone: ({ output }) => ({ target: 'model', context: { childOutput: output } }),
      },
    },
    model: {
      invoke: {
        src: 'modelCall',
        input: { modelRef: 'fake/model', request: new RequestAssembler().assemble() },
        onDone: ({ output }) => ({ target: 'done', context: { text: output.text } }),
      },
    },
    done: { type: 'final', output: ({ context }) => context },
  },
});

const run = (machine: typeof parent) => toPromise(createActor(machine).start());

describe('fakeMachine', () => {
  test('substitutes promise and state machine children and records root calls', async () => {
    const stubs = [
      createAsyncLogic({ run: async () => 'stubbed' }),
      setup({}).createMachine({ type: 'final', output: 'stubbed' }),
    ];
    for (const stub of stubs) {
      const fake = fakeMachine(parent, {
        modelResponses: [{ text: 'root reply' }],
        children: { worker: stub },
      });
      await expect(run(fake.machine)).resolves.toEqual({
        childOutput: 'stubbed',
        text: 'root reply',
      });
      expect(fake.fakes.modelCaller.calls).toHaveLength(1);
      expect(fake.fakes.classifyCaller.calls).toHaveLength(0);
      expect(fake.childFakes).toEqual({});
    }
    expect(parent.sources.actors['worker']).toBe(child);
  });

  test('recursively binds remaining real children to the root fakes', async () => {
    const fake = fakeMachine(parent, {
      modelResponses: [{ text: 'root' }],
      classifyResponses: [{ label: 'yes' }],
    });
    await expect(run(fake.machine)).resolves.toEqual({ childOutput: 'real child', text: 'root' });
    expect(fake.fakes.classifyCaller.calls).toHaveLength(1);
    expect(leaf.sources.actors['classifyCall']).toBe(classifyCall);
  });

  test('isolates real child queues and recordings across concurrent and sequential fakeMachine runs', async () => {
    const overrides = {
      modelResponses: [{ text: 'root' }],
      children: { worker: { real: true, fakes: { classifyResponses: [{ label: 'yes' }] } } },
    } satisfies Parameters<typeof fakeMachine>[1];
    const first = fakeMachine(parent, overrides);
    const second = fakeMachine(parent, overrides);
    await Promise.all([run(first.machine), run(second.machine)]);
    const third = fakeMachine(parent, overrides);
    await run(third.machine);
    for (const fake of [first, second, third]) {
      expect(fake.childFakes['worker']?.classifyCaller.calls).toHaveLength(1);
      expect(fake.fakes.classifyCaller.calls).toHaveLength(0);
      expect(fake.fakes.modelCaller.calls).toHaveLength(1);
    }
    expect(first.childFakes['worker']).not.toBe(second.childFakes['worker']);
    expect(first.fakes.modelCaller).not.toBe(third.fakes.modelCaller);
  });

  test('rejects unknown child keys and real overrides for non-machine actors', () => {
    expect(() => fakeMachine(parent, { children: { missing: child } })).toThrow(
      'Unknown child actor',
    );
    expect(() =>
      fakeMachine(parent, {
        children: { modelCall: { real: true, fakes: {} } },
      }),
    ).toThrow('is not a state machine');
  });
});

test('fakeMachine keeps real child scripts separate from root scripts of the same kind', async () => {
  const worker = setup({ actors: { classifyCall } }).createMachine({
    initial: 'calling',
    states: {
      calling: {
        invoke: {
          src: 'classifyCall',
          input: { modelRef: 'fake/model', prompt: 'child', labels: ['child'] },
          onDone: { target: 'done' },
        },
      },
      done: { type: 'final' },
    },
  });
  const root = setup({ actors: { worker, classifyCall } }).createMachine({
    initial: 'calling',
    states: {
      calling: {
        invoke: {
          src: 'classifyCall',
          input: { modelRef: 'fake/model', prompt: 'root', labels: ['root'] },
          onDone: { target: 'working' },
        },
      },
      working: { invoke: { src: 'worker', onDone: { target: 'done' } } },
      done: { type: 'final', output: 'finished' },
    },
  });
  const fake = fakeMachine(root, {
    classifyResponses: [{ label: 'root' }],
    children: { worker: { real: true, fakes: { classifyResponses: [{ label: 'child' }] } } },
  });
  await expect(toPromise(createActor(fake.machine).start())).resolves.toBe('finished');
  expect(fake.fakes.classifyCaller.calls.map((call) => call.prompt)).toEqual(['root']);
  expect(fake.childFakes['worker']?.classifyCaller.calls.map((call) => call.prompt)).toEqual([
    'child',
  ]);
});
