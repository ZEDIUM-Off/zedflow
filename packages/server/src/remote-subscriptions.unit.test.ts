import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vite-plus/test';
import type { RunUpdate } from '@zf/client';
import { limitsFor } from './options.ts';
import { RemoteRequests } from './remote-requests.ts';
import { RemoteSubscriptions } from './remote-subscriptions.ts';
import { Wire } from './wire.ts';
import { snapshot, target } from '../tests/support/fake-host.ts';

const open = () => {
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  const limits = limitsFor();
  const wire = new Wire(input, output, limits);
  const rpc = new RemoteRequests(wire, limits);
  return {
    wire,
    subscriptions: new RemoteSubscriptions(rpc, wire, limits),
    send: (frame: unknown) => input.write(`${JSON.stringify(frame)}\n`),
    notify: (sequence: number, update: RunUpdate, subscriptionId = '1') =>
      input.write(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'run/update', params: { sequence, update, subscriptionId } })}\n`,
      ),
  };
};

describe('remote subscription boundary', () => {
  it('rejects acknowledgements without a preceding initial snapshot', async () => {
    const peer = open();
    const pending = peer.subscriptions.subscribe(target, () => {});
    peer.send({ jsonrpc: '2.0', id: 1, result: { subscriptionId: '1' } });
    await expect(pending).rejects.toThrow('initial snapshot');
    await peer.wire.closed;
  });
  it('rejects mismatched acknowledgement identities', async () => {
    const peer = open();
    const pending = peer.subscriptions.subscribe(target, () => {});
    peer.notify(1, { type: 'snapshot', view: snapshot() });
    peer.send({ jsonrpc: '2.0', id: 1, result: { subscriptionId: 'other' } });
    await expect(pending).rejects.toThrow('mismatched subscription');
    await peer.wire.closed;
  });
  it.each<RunUpdate>([
    { type: 'snapshot', view: snapshot() },
    { type: 'snapshot', view: { ...snapshot(1), projectId: 'other' } },
    { type: 'gap', dropped: 2 },
  ])('disconnects on invalid updates and reports a recovery gap %j', async (update) => {
    const peer = open();
    const received: RunUpdate[] = [];
    const pending = peer.subscriptions.subscribe(target, (value) => received.push(value));
    peer.notify(1, { type: 'snapshot', view: snapshot() });
    peer.send({ jsonrpc: '2.0', id: 1, result: { subscriptionId: '1' } });
    await pending;
    peer.notify(2, update);
    await peer.wire.closed;
    expect(received.at(-1)).toEqual({ type: 'gap', dropped: 1 });
  });
  it('detects a lost notification sequence independently of view revisions', async () => {
    const peer = open();
    const pending = peer.subscriptions.subscribe(target, () => {});
    peer.notify(1, { type: 'snapshot', view: snapshot() });
    peer.send({ jsonrpc: '2.0', id: 1, result: { subscriptionId: '1' } });
    await pending;
    peer.notify(3, { type: 'emitted', event: { type: 'tick' } });
    await peer.wire.closed;
  });
  it('discards queued updates for an inactive observer until unsubscribe acknowledgement', async () => {
    const peer = open();
    const received: RunUpdate[] = [];
    const pending = peer.subscriptions.subscribe(target, (value) => received.push(value));
    peer.notify(1, { type: 'snapshot', view: snapshot() });
    peer.send({ jsonrpc: '2.0', id: 1, result: { subscriptionId: '1' } });
    const stop = await pending;
    stop();
    stop();
    peer.notify(2, { type: 'emitted', event: { type: 'tick' } });
    peer.send({ jsonrpc: '2.0', id: 2, result: {} });
    expect(received).toHaveLength(1);
    expect(peer.wire.ended).toBe(false);
    peer.wire.close();
  });
  it('retains a failed initial observer tombstone until unsubscribe acknowledgement', async () => {
    const peer = open();
    const pending = peer.subscriptions.subscribe(target, () => {
      throw new Error('local observer');
    });
    peer.notify(1, { type: 'snapshot', view: snapshot() });
    peer.send({ jsonrpc: '2.0', id: 1, result: { subscriptionId: '1' } });
    await expect(pending).rejects.toThrow('local observer');
    peer.notify(2, { type: 'emitted', event: { type: 'queued' } });
    expect(peer.wire.ended).toBe(false);
    peer.send({ jsonrpc: '2.0', id: 2, result: {} });
    peer.wire.close();
  });
});
