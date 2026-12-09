import {
  CredentialBarrier,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  ModelRegistry,
} from '@zf/ai';
import { describe, expect, test } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { RequestAssembler } from '../request/assemble.ts';
import { HistoryElement } from '../request/history-element.ts';
import { SystemPromptElement } from '../request/system-prompt-element.ts';
import { createModelCallActor, PiModelCaller } from './model-call.ts';
import type { ModelCallDelta } from './types.ts';

const buildRequest = (prompt: string) =>
  new RequestAssembler([
    new SystemPromptElement('Be concise.'),
    new HistoryElement([{ role: 'user', content: prompt, timestamp: 1 }]),
  ]).assemble();

describe('PiModelCaller & createModelCallActor', () => {
  test('streams deltas via XState v6 actor and returns JSON-serializable ModelCallResult', async () => {
    const faux = fauxProvider({
      provider: 'faux',
      models: [{ id: 'chat-1', reasoning: true }],
    });
    faux.setResponses([
      fauxAssistantMessage([
        fauxThinking('reasoning step'),
        fauxText('Hello with secret sk-live-999'),
        fauxToolCall('lookup', { key: 'status' }, { id: 'tc-1' }),
      ]),
    ]);
    const credentials = new CredentialBarrier();
    credentials.seal('faux', 'sk-live-999');

    const registry = new ModelRegistry({ includeBuiltins: false, providers: [faux.provider] });
    const caller = new PiModelCaller({ registry, credentials });
    const emitted: ModelCallDelta[] = [];
    const callbackDeltas: ModelCallDelta[] = [];
    const logic = createModelCallActor(caller, {
      onDelta: (delta) => {
        callbackDeltas.push(delta);
      },
    });
    const actor = createActor(logic, {
      input: {
        modelRef: 'faux/chat-1',
        request: buildRequest('Hi'),
        thinkingLevel: 'low',
        temperature: 0.2,
      },
    });
    actor.on('model.delta', (event) => {
      emitted.push(event.delta);
    });
    actor.start();

    const result = await toPromise(actor);
    expect(result.modelRef).toBe('faux/chat-1');
    expect(typeof result.usage.inputTokens).toBe('number');
    expect(typeof result.usage.outputTokens).toBe('number');
    expect(typeof result.usage.costUsd).toBe('number');
    expect(result.text).toBe('Hello with secret [REDACTED]');
    expect(result.thinking).toBe('reasoning step');
    expect(result.toolCalls).toEqual([
      { id: 'tc-1', name: 'lookup', arguments: { key: 'status' } },
    ]);
    expect(emitted.length).toBeGreaterThan(0);
    expect(callbackDeltas.length).toBe(emitted.length);
  });

  test('propagates AbortSignal when model actor is stopped', async () => {
    let observedAbort = false;
    const logic = createModelCallActor({
      call: (_input, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => {
            observedAbort = true;
            reject(new Error('aborted'));
          });
        }),
    });
    const actor = createActor(logic, {
      input: { modelRef: 'faux/chat-1', request: buildRequest('Wait') },
    });
    actor.start();
    actor.stop();
    expect(observedAbort).toBe(true);
  });
});
