import { expect, test, vi } from 'vite-plus/test';
import { fakeClient, target } from '../tests/support/fake-client.ts';
import { createTerminal } from '../tests/support/fake-terminal.ts';
import { Attachment } from './attachment.ts';
import { Extensions } from './extensions.ts';
import { Screen } from './screen.ts';

const fixture = () => {
  const fake = fakeClient();
  const screen = new Screen(createTerminal());
  const lifetime = new AbortController();
  const fail = vi.fn();
  const attachment = new Attachment(
    {
      client: fake.client,
      target,
      screen,
      extensions: new Extensions([]),
      view: () => fake.state.view,
      closed: () => lifetime.signal.aborted,
      exit: () => lifetime.abort(),
    },
    fail,
  );
  return { ...fake, attachment, screen, fail, lifetime };
};

test('requires a first snapshot and releases the subscription exactly once', async () => {
  const { attachment, state, listeners } = fixture();
  expect(() => attachment.view()).toThrow('No initial run snapshot');
  await attachment.open();
  expect(attachment.view()).toEqual(state.view);
  attachment.close();
  attachment.close();
  expect(state.disconnects).toBe(1);
  expect(listeners.size).toBe(0);
  expect(state.sent).toEqual([]);
});

test('an early gap fails the initial attachment without rendering subsequent fragments', async () => {
  const { attachment, screen, emit, state } = fixture();
  const blocks = vi.spyOn(screen, 'blocks');
  const opening = attachment.open();
  emit({ type: 'gap', dropped: 2 });
  emit({ type: 'emitted', event: { type: 'model.delta', text: 'discontinuous' } });
  await expect(opening).rejects.toThrow('Gap during attachment');
  expect(blocks).toHaveBeenCalledOnce();
  expect(state).toMatchObject({ subscriptions: 1, disconnects: 1, sent: [] });
});

test('revokes control during a gap and does not reconnect if detached in the same tick', async () => {
  const { attachment, emit, lifetime, state } = fixture();
  await attachment.open();
  emit({ type: 'gap', dropped: 1 });
  expect(attachment.view()).toMatchObject({ interactive: false, events: [] });
  expect(state.view.interactive).toBe(true);
  lifetime.abort();
  await Promise.resolve();
  expect(state).toMatchObject({ subscriptions: 1, disconnects: 1, sent: [] });
});

test('releases a late acknowledgement and ignores updates after the session closes', async () => {
  const { attachment, emit, lifetime, listeners, state } = fixture();
  const opening = attachment.open();
  lifetime.abort();
  emit({ type: 'snapshot', view: { ...state.view, version: 3 } });
  await opening;
  expect(attachment.view().version).toBe(1);
  expect(listeners.size).toBe(0);
  expect(state.disconnects).toBe(1);
});

test('routes a rendering failure to the session rather than throwing into the source', async () => {
  const { attachment, screen, emit, fail } = fixture();
  await attachment.open();
  const failure = new Error('terminal unavailable');
  vi.spyOn(screen, 'blocks').mockImplementationOnce(() => {
    throw failure;
  });
  expect(() => emit({ type: 'activity', event: { type: 'START' } })).not.toThrow();
  expect(fail).toHaveBeenCalledExactlyOnceWith(failure);
  attachment.close();
});
