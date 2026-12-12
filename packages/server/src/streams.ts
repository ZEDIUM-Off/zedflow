import type { Readable, Writable } from 'node:stream';
import type { ZedflowClient } from '@zf/client';
import { limitsFor, type ServerHandle, type TransportOptions } from './options.ts';
import { PROTOCOL_VERSION } from './protocol.ts';
import { RemoteRequests } from './remote-requests.ts';
import { RemoteSubscriptions } from './remote-subscriptions.ts';
import { ServerPeer } from './server-peer.ts';
import { Wire } from './wire.ts';

export interface RemoteZedflowClient extends ZedflowClient {
  readonly close: () => Promise<void>;
  readonly closed: Promise<void>;
}

export const serveStreams = (
  input: Readable,
  output: Writable,
  host: ZedflowClient,
  options?: TransportOptions,
): ServerHandle => {
  const limits = limitsFor(options);
  const wire = new Wire(input, output, limits);
  new ServerPeer(host, wire, limits);
  return handleFor(wire);
};

/** Does not own or destroy process streams. stdout must be reserved exclusively for ZCP. */
export const serveStdio = (host: ZedflowClient, options?: TransportOptions): ServerHandle => {
  const limits = limitsFor(options);
  const wire = new Wire(process.stdin, process.stdout, limits, false);
  new ServerPeer(host, wire, limits);
  return handleFor(wire);
};

export const connectStreams = async (
  input: Readable,
  output: Writable,
  options?: TransportOptions,
): Promise<RemoteZedflowClient> => {
  const limits = limitsFor(options);
  const wire = new Wire(input, output, limits);
  const rpc = new RemoteRequests(wire, limits);
  const subscriptions = new RemoteSubscriptions(rpc, wire, limits);
  try {
    const hello = await rpc.call<{ capabilities: string[] }>('initialize', {
      protocolVersion: PROTOCOL_VERSION,
    });
    return {
      ...handleFor(wire),
      projects: () => rpc.call('projects/list', {}),
      machines: (target) => rpc.call('machines/list', target),
      runs: (filter) => rpc.call('runs/list', filter),
      read: (target) => rpc.call('run/read', target),
      subscribe: subscriptions.subscribe,
      ...optionalOperations(rpc, hello.capabilities),
    };
  } catch (error) {
    wire.close();
    throw error;
  }
};

const optionalOperations = (
  rpc: RemoteRequests,
  capabilities: string[],
): Partial<ZedflowClient> => ({
  ...(capabilities.includes('query') ? { query: (query) => rpc.call('run/query', query) } : {}),
  ...(capabilities.includes('check') ? { check: (event) => rpc.call('run/check', event) } : {}),
  ...(capabilities.includes('send') ? { send: (event) => rpc.call('run/send', event) } : {}),
  ...(capabilities.includes('start') ? { start: (request) => rpc.call('run/start', request) } : {}),
  ...(capabilities.includes('resume')
    ? { resume: (target) => rpc.call('run/resume', target) }
    : {}),
});

const handleFor = (wire: Wire): ServerHandle => ({
  close: () => {
    wire.close();
    return wire.closed;
  },
  closed: wire.closed,
});
