import { describe, expect, it, vi } from 'vite-plus/test';
import type { CheckResult } from '@zf/client';
import { parseEvent, sendEvent } from './send.ts';
import type { TuiContext } from './context.ts';
import { Extensions } from './extensions.ts';
import { Screen } from './screen.ts';
import { createTerminal } from '../tests/support/fake-terminal.ts';
import { fakeClient, target } from '../tests/support/fake-client.ts';

const sendContext = () => {
  const fake = fakeClient();
  const state = { closed: false };
  const context: TuiContext = {
    client: fake.client,
    target,
    screen: new Screen(createTerminal()),
    extensions: new Extensions([]),
    view: () => fake.state.view,
    closed: () => state.closed,
    exit: () => {
      state.closed = true;
    },
  };
  return { ...fake, context, lifecycle: state };
};

const deferredCheck = () => {
  let resolve: ((result: CheckResult) => void) | undefined;
  const promise = new Promise<CheckResult>((done) => {
    resolve = done;
  });
  return { promise, resolve: (result: CheckResult) => resolve?.(result) };
};

describe('sendEvent session queue', () => {
  it('orders model and prompt checks and sends even when the later check could finish first', async () => {
    const app = sendContext();
    const first = deferredCheck();
    const check = vi.spyOn(app.client, 'check').mockImplementationOnce(() => first.promise);
    const model = sendEvent(app.context, { type: 'SET_MODEL', model: 'fake/two' });
    const prompt = sendEvent(app.context, { type: 'PROMPT', text: 'next' });
    await Promise.resolve();
    expect(check).toHaveBeenCalledTimes(1);
    expect(app.state.sent).toEqual([]);
    first.resolve({ status: 'accepted' });
    await Promise.all([model, prompt]);
    expect(app.state.sent.map(({ event }) => event.type)).toEqual(['SET_MODEL', 'PROMPT']);
    expect(check).toHaveBeenCalledTimes(2);
    expect(new Set(app.state.sent.map(({ requestId }) => requestId)).size).toBe(2);
  });

  it('keeps processing after a failed check without sending the rejected event', async () => {
    const app = sendContext();
    vi.spyOn(app.client, 'check').mockRejectedValueOnce(new Error('check failed'));
    const rejected = sendEvent(app.context, { type: 'SET_MODEL', model: 'fake/two' });
    const next = sendEvent(app.context, { type: 'PROMPT', text: 'still allowed' });
    await expect(rejected).rejects.toThrow('check failed');
    await next;
    expect(app.state.sent.map(({ event }) => event.type)).toEqual(['PROMPT']);
  });

  it('never sends pending or queued work after detach and does not check queued work', async () => {
    const app = sendContext();
    const first = deferredCheck();
    const check = vi.spyOn(app.client, 'check').mockReturnValueOnce(first.promise);
    const pending = sendEvent(app.context, { type: 'PROMPT', text: 'pending' });
    const queued = sendEvent(app.context, { type: 'CANCEL' });
    const result = Promise.allSettled([pending, queued]);
    await Promise.resolve();
    app.context.exit();
    first.resolve({ status: 'accepted' });
    expect((await result).map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    expect(check).toHaveBeenCalledTimes(1);
    expect(app.state.sent).toEqual([]);
  });

  it('resets transient renderers before dispatch for prompt, cancel and reset only', async () => {
    const app = sendContext();
    const reset = vi.spyOn(app.context.extensions, 'reset');
    const send = vi.spyOn(app.client, 'send').mockImplementation(() => {
      expect(reset).toHaveBeenCalledOnce();
      return Promise.resolve({ status: 'applied', persisted: true });
    });
    for (const type of ['PROMPT', 'CANCEL', 'RESET']) {
      reset.mockClear();
      await sendEvent(app.context, { type });
    }
    reset.mockClear();
    send.mockRestore();
    await sendEvent(app.context, { type: 'STEER', text: 'continue' });
    expect(reset).not.toHaveBeenCalled();
  });

  it('does not serialize unrelated sessions behind a stalled check', async () => {
    const first = sendContext();
    const second = sendContext();
    const check = deferredCheck();
    vi.spyOn(first.client, 'check').mockReturnValueOnce(check.promise);
    const pending = sendEvent(first.context, { type: 'PROMPT', text: 'slow' });
    await sendEvent(second.context, { type: 'PROMPT', text: 'fast' });
    expect(second.state.sent).toHaveLength(1);
    expect(first.state.sent).toHaveLength(0);
    check.resolve({ status: 'accepted' });
    await pending;
  });
});

describe('parseEvent generic typed JSON entry', () => {
  it('retains the typed event payload without inventing machine-specific schema validation', () => {
    expect(parseEvent('{"type":"APPEND","entry":{"text":"hello","tags":["one"]}}')).toEqual({
      type: 'APPEND',
      entry: { text: 'hello', tags: ['one'] },
    });
  });

  it('rejects invalid JSON and values without a nonempty string event type', () => {
    for (const text of [
      'not json',
      'null',
      '[]',
      '1',
      '"PROMPT"',
      '{}',
      '{"type":1}',
      '{"type":""}',
    ]) {
      expect(() => parseEvent(text)).toThrow();
    }
  });

  it('treats remote-looking names and prototype keys as inert data, never executable extensions', () => {
    const event = parseEvent(
      '{"type":"CUSTOM","__proto__":{"polluted":true},"extension":"/tmp/untrusted.js"}',
    );
    expect(Object.getPrototypeOf(event)).toBe(Object.prototype);
    expect(Object.hasOwn(event, '__proto__')).toBe(true);
    expect(event['extension']).toBe('/tmp/untrusted.js');
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });
});
