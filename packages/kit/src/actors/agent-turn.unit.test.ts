import { describe, expect, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { createFakeKitActors } from '../testing/fakes.ts';
import { createAgentTurnLogic } from './agent-turn.ts';

const deferred = <T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} => {
  let resolveFn!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    resolveFn = resolve;
  });
  return { promise, resolve: resolveFn };
};

describe('createAgentTurnLogic', () => {
  test('executes multi-step tool loop and returns final reply and messages', async () => {
    const fake = createFakeKitActors({
      modelResponses: [
        {
          text: 'Running tools',
          toolCalls: [
            { id: 'tc-1', name: 'read_a', arguments: { file: 'a.txt' } },
            { id: 'tc-2', name: 'read_b', arguments: { file: 'b.txt' } },
          ],
        },
        { text: 'Combined result: A + B.' },
      ],
      toolHandlers: {
        read_a: () => ({ text: 'A' }),
        read_b: () => ({ text: 'B' }),
      },
    });
    const actor = createActor(createAgentTurnLogic(fake.actors), {
      input: {
        modelRef: 'fake/chat',
        systemPrompt: 'Summarize files.',
        messages: [{ role: 'user', content: 'Read a and b', timestamp: 1 }],
      },
    }).start();

    const output = await toPromise(actor);
    expect(output.status).toBe('done');
    if (output.status === 'done') {
      expect(output.reply).toBe('Combined result: A + B.');
      expect(output.steps).toBe(2);
      expect(output.toolCallsExecuted).toBe(2);
      expect(output.messages.map((m) => m.role)).toEqual([
        'user',
        'assistant',
        'toolResult',
        'toolResult',
        'assistant',
      ]);
    }
  });

  test('applies STEER events queued during callingModel and executingTools', async () => {
    const firstModelGate = deferred<void>();
    const toolGate = deferred<void>();
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await firstModelGate.promise;
          return { text: '', toolCalls: [{ id: 'tc-1', name: 'check', arguments: {} }] };
        },
        { text: 'Done with steering.' },
      ],
      toolHandlers: {
        check: async () => {
          await toolGate.promise;
          return { text: 'checked' };
        },
      },
    });
    const actor = createActor(createAgentTurnLogic(fake.actors), {
      input: {
        modelRef: 'fake/chat',
        messages: [{ role: 'user', content: 'Start', timestamp: 1 }],
      },
    }).start();

    actor.send({ type: 'STEER', text: 'Be brief.' });
    firstModelGate.resolve();
    await Promise.resolve();
    actor.send({ type: 'STEER', text: 'Include summary.' });
    toolGate.resolve();

    const output = await toPromise(actor);
    expect(output.status).toBe('done');
    const secondCallMessages = fake.modelCaller.calls[1]?.request.messages ?? [];
    expect(secondCallMessages.some((m) => m.role === 'user' && m.content === 'Be brief.')).toBe(
      true,
    );
    expect(
      secondCallMessages.some((m) => m.role === 'user' && m.content === 'Include summary.'),
    ).toBe(true);
  });

  test('re-enters callingModel when STEER arrives during final model response', async () => {
    const gate = deferred<void>();
    const fake = createFakeKitActors({
      modelResponses: [
        async () => {
          await gate.promise;
          return { text: 'Initial answer' };
        },
        { text: 'Steered answer' },
      ],
    });
    const actor = createActor(createAgentTurnLogic(fake.actors), {
      input: {
        modelRef: 'fake/chat',
        messages: [{ role: 'user', content: 'Hi', timestamp: 1 }],
      },
    }).start();

    actor.send({ type: 'STEER', text: 'Actually make it formal.' });
    gate.resolve();

    const output = await toPromise(actor);
    expect(output.status).toBe('done');
    if (output.status === 'done') {
      expect(output.reply).toBe('Steered answer');
      expect(output.steps).toBe(2);
    }
  });

  test('stops cleanly on CANCEL and respects maxSteps limit', async () => {
    const gate = deferred<void>();
    const cancelFake = createFakeKitActors({
      modelResponses: [
        async () => {
          await gate.promise;
          return { text: 'never reached' };
        },
      ],
    });
    const cancelActor = createActor(createAgentTurnLogic(cancelFake.actors), {
      input: {
        modelRef: 'fake/chat',
        messages: [{ role: 'user', content: 'Wait', timestamp: 1 }],
      },
    }).start();
    cancelActor.send({ type: 'CANCEL' });
    const cancelled = await toPromise(cancelActor);
    expect(cancelled.status).toBe('cancelled');

    const cappedFake = createFakeKitActors({
      modelResponses: [
        { text: 'Calling tool', toolCalls: [{ id: 'tc-1', name: 'loop', arguments: {} }] },
      ],
      toolHandlers: { loop: () => ({ text: 'should not run' }) },
    });
    const cappedActor = createActor(createAgentTurnLogic(cappedFake.actors), {
      input: {
        modelRef: 'fake/chat',
        messages: [{ role: 'user', content: 'Loop', timestamp: 1 }],
        maxSteps: 1,
      },
    }).start();
    const capped = await toPromise(cappedActor);
    expect(capped.status).toBe('done');
    if (capped.status === 'done') {
      expect(capped.steps).toBe(1);
      expect(capped.toolCallsExecuted).toBe(0);
    }
  });

  test('transitions to failed on model error and surfaces interrupted tool outcomes back to the model', async () => {
    const errorFake = createFakeKitActors({
      modelResponses: [
        () => {
          throw new Error('provider offline');
        },
      ],
    });
    const errorActor = createActor(createAgentTurnLogic(errorFake.actors), {
      input: {
        modelRef: 'fake/chat',
        messages: [{ role: 'user', content: 'Fail', timestamp: 1 }],
      },
    }).start();
    const failed = await toPromise(errorActor);
    expect(failed.status).toBe('failed');
    if (failed.status === 'failed') {
      expect(failed.error).toBe('provider offline');
    }

    const interruptedFake = createFakeKitActors({
      modelResponses: [
        { text: '', toolCalls: [{ id: 'tc-deploy', name: 'deploy', arguments: {} }] },
        { text: 'Deployment was interrupted; please verify cluster state.' },
      ],
      toolHandlers: {
        deploy: () => ({
          ok: false,
          outcome: 'interrupted',
          text: 'step 1 uploaded',
          error: 'Tool "deploy" was interrupted by a restart and may have partially run.',
        }),
      },
    });
    const interruptedActor = createActor(createAgentTurnLogic(interruptedFake.actors), {
      input: {
        modelRef: 'fake/chat',
        messages: [{ role: 'user', content: 'Deploy release', timestamp: 1 }],
      },
    }).start();
    const recovered = await toPromise(interruptedActor);
    expect(recovered.status).toBe('done');
    const secondPromptMessages = interruptedFake.modelCaller.calls[1]?.request.messages ?? [];
    const toolMsg = secondPromptMessages.find((m) => m.role === 'toolResult');
    expect(toolMsg?.role).toBe('toolResult');
    if (toolMsg?.role === 'toolResult') {
      expect(toolMsg.isError).toBe(true);
      expect(toolMsg.content).toContain('interrupted by a restart');
      expect(toolMsg.content).toContain('step 1 uploaded');
    }
  });
});
