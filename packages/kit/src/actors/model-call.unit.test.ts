import {
  CredentialBarrier,
  createAssistantMessageEventStream,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxThinking,
  fauxToolCall,
  ModelRegistry,
} from '@zf/ai';
import { describe, expect, test, vi } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { RequestAssembler } from '../request/assemble.ts';
import { HistoryElement } from '../request/history-element.ts';
import { SystemPromptElement } from '../request/system-prompt-element.ts';
import { createModelCallActor, PiModelCaller } from './model-call.ts';
import type { ModelCallDelta } from './types.ts';

const deltaText = (deltas: ModelCallDelta[], type: ModelCallDelta['type']) =>
  deltas
    .filter((delta) => delta.type === type)
    .map(({ delta }) => delta)
    .join('');

const buildRequest = (prompt: string) =>
  new RequestAssembler([
    new SystemPromptElement('Be concise.'),
    new HistoryElement([{ role: 'user', content: prompt, timestamp: 1 }]),
  ]).assemble();

describe('PiModelCaller & createModelCallActor', () => {
  test.each([1, 100])(
    'streams sanitized split/whole deltas with token size %i',
    async (tokenSize) => {
      const faux = fauxProvider({
        provider: 'faux',
        models: [{ id: 'chat-1', reasoning: true }],
        tokenSize: { min: tokenSize, max: tokenSize },
      });
      faux.setResponses([
        fauxAssistantMessage([
          fauxThinking('reasoning step sk-live-999'),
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
        onDelta: (delta) => callbackDeltas.push(delta),
      });
      const actor = createActor(logic, {
        input: {
          modelRef: 'faux/chat-1',
          request: buildRequest('Hi'),
          thinkingLevel: 'low',
          temperature: 0.2,
        },
      });
      actor.on('model.delta', (event) => emitted.push(event.delta));
      actor.start();

      const result = await toPromise(actor);
      expect(result.modelRef).toBe('faux/chat-1');
      expect(typeof result.usage.inputTokens).toBe('number');
      expect(typeof result.usage.outputTokens).toBe('number');
      expect(typeof result.usage.costUsd).toBe('number');
      expect(result.text).toBe('Hello with secret [REDACTED]');
      expect(result.thinking).toBe('reasoning step [REDACTED]');
      expect(result.toolCalls).toEqual([
        { id: 'tc-1', name: 'lookup', arguments: { key: 'status' } },
      ]);
      expect(emitted.length).toBeGreaterThan(0);
      expect(callbackDeltas).toEqual(emitted);
      expect(deltaText(emitted, 'text_delta')).toBe('Hello with secret [REDACTED]');
      expect(deltaText(emitted, 'thinking_delta')).toBe('reasoning step [REDACTED]');
      expect(JSON.stringify(emitted)).not.toContain('sk-live-999');
    },
  );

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

test.each(['stop', 'error', 'aborted', 'signal', 'throw'] as const)(
  'PiModelCaller flushes pending safe suffix only on normal completion: %s',
  async (ending) => {
    const faux = fauxProvider({ provider: 'scripted', models: [{ id: 'chat' }] });
    const registry = new ModelRegistry({ includeBuiltins: false, providers: [faux.provider] });
    const credentials = new CredentialBarrier();
    credentials.seal('scripted', 'secret');
    const stream = createAssistantMessageEventStream();
    const partial = fauxAssistantMessage('safe se');
    stream.push({ type: 'start', partial });
    stream.push({ type: 'text_delta', contentIndex: 0, delta: 'safe se', partial });
    stream.end(partial);
    if (ending === 'error' || ending === 'aborted') {
      partial.stopReason = ending;
    }
    if (ending === 'throw') {
      vi.spyOn(stream, 'result').mockRejectedValue(new Error('offline stream failure'));
    }
    const stub = vi.spyOn(registry.piModels, 'streamSimple').mockReturnValue(stream);
    const controller = new AbortController();
    const output: string[] = [];
    try {
      const call = new PiModelCaller({ registry, credentials }).call(
        { modelRef: 'scripted/chat', request: buildRequest('Hi') },
        {
          signal: controller.signal,
          onDelta: ({ delta }) => {
            output.push(delta);
            if (ending === 'signal') {
              controller.abort();
            }
          },
        },
      );
      if (ending === 'throw') {
        await expect(call).rejects.toThrow('offline stream failure');
      } else {
        await call;
      }
      expect(output.join('')).toBe(ending === 'stop' ? 'safe se' : 'safe ');
    } finally {
      stub.mockRestore();
    }
  },
);
