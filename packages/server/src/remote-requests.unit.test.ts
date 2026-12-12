import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vite-plus/test';
import { limitsFor } from './options.ts';
import { RemoteRequests } from './remote-requests.ts';
import { Wire } from './wire.ts';

const remote = () => {
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  const wire = new Wire(input, output, limitsFor());
  return {
    input,
    output,
    wire,
    rpc: new RemoteRequests(wire, limitsFor()),
    send: (value: unknown) => input.write(`${JSON.stringify(value)}\n`),
  };
};

describe('remote request validation', () => {
  it('correlates concurrent out-of-order results', async () => {
    const peer = remote();
    const one = peer.rpc.call('projects/list', {});
    const two = peer.rpc.call('machines/list', { projectId: 'p' });
    peer.send({ jsonrpc: '2.0', id: 2, result: [{ id: 'm' }] });
    peer.send({ jsonrpc: '2.0', id: 1, result: [{ id: 'p' }] });
    expect(await two).toEqual([{ id: 'm' }]);
    expect(await one).toEqual([{ id: 'p' }]);
    peer.wire.close();
  });
  it('propagates safe wire errors and continues using the connection', async () => {
    const peer = remote();
    const one = peer.rpc.call('projects/list', {});
    peer.send({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'Host operation failed' } });
    await expect(one).rejects.toMatchObject({ name: 'RpcError', code: -32000 });
    expect(peer.wire.ended).toBe(false);
    peer.wire.close();
  });
  it.each([
    { jsonrpc: '2.0', id: 1, result: [{ id: 'p', context: 'secret' }] },
    { jsonrpc: '2.0', id: 999, result: [] },
    { jsonrpc: '2.0', id: '1', result: [] },
    { jsonrpc: '2.0', id: 1, result: [], error: { code: 1, message: 'bad' } },
    { jsonrpc: '1.0', id: 1, result: [] },
  ])('disconnects invalid results or response identities %j', async (frame) => {
    const peer = remote();
    const pending = peer.rpc.call('projects/list', {});
    peer.send(frame);
    await expect(pending).rejects.toThrow();
    await peer.wire.closed;
  });
  it('rejects invalid outgoing DTOs before sending or allocating a pending slot', async () => {
    const peer = remote();
    await expect(peer.rpc.call('run/send', { event: { type: 'X' } })).rejects.toThrow();
    expect(peer.wire.ended).toBe(false);
    peer.wire.close();
    await expect(peer.rpc.call('projects/list', {})).rejects.toThrow('closed');
  });
});
