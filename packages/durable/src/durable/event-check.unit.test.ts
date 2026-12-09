import { describe, expect, test } from 'vite-plus/test';
import { createMachine } from 'xstate';
import { createDurable } from 'xstate/durable';
import { HostDurableAdapter } from './adapter.ts';
import { checkExternalEvent } from './event-check.ts';

describe('checkExternalEvent', () => {
  test('preserves accepted, unhandled, and rejection reasons without changing the snapshot', () => {
    const machine = createMachine({
      id: 'checked',
      initial: 'open',
      states: {
        open: {
          on: {
            ACCEPT: { target: 'open' },
            DENY: ({ reject }) => reject([{ type: 'notAllowed' }]),
          },
        },
      },
    });
    const [snapshot] = createDurable(
      machine,
      new HostDurableAdapter({ runId: 'check' }),
    ).initialTransition();
    expect(checkExternalEvent(snapshot, { type: 'ACCEPT' })).toEqual({ status: 'accepted' });
    expect(checkExternalEvent(snapshot, { type: 'OTHER' })).toEqual({ status: 'unhandled' });
    expect(checkExternalEvent(snapshot, { type: 'DENY' })).toMatchObject({
      status: 'rejected',
      rejections: [{ reasons: [{ type: 'notAllowed' }] }],
    });
    expect(snapshot.value).toBe('open');
    expect(checkExternalEvent(null, { type: 'OTHER' })).toBeUndefined();
  });
});
