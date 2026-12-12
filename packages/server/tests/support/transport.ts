import { PassThrough } from 'node:stream';
import { createInterface } from 'node:readline';
import type { ZedflowClient } from '@zf/client';
import {
  connectStreams,
  serveStreams,
  type TransportOptions,
  type RemoteZedflowClient,
  type ServerHandle,
} from '../../src/index.ts';

interface Pair {
  readonly server: ServerHandle;
  readonly client: RemoteZedflowClient;
  readonly input: PassThrough;
  readonly output: PassThrough;
}
interface RawPeer extends Omit<Pair, 'client'> {
  readonly send: (method: string, params?: unknown, id?: string | number) => void;
  readonly next: () => Promise<unknown>;
}
export const openPair = async (host: ZedflowClient, options?: TransportOptions): Promise<Pair> => {
  const input = new PassThrough();
  const output = new PassThrough();
  const server = serveStreams(input, output, host, options);
  const client = await connectStreams(output, input, options);
  return { server, client, input, output };
};
export const openRaw = (host: ZedflowClient, options?: TransportOptions): RawPeer => {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines = createInterface({ input: output })[Symbol.asyncIterator]();
  const server = serveStreams(input, output, host, options);
  return {
    input,
    output,
    server,
    send: (method: string, params: unknown = {}, id: string | number = 1): void => {
      input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    },
    next: async (): Promise<unknown> => {
      const line = await lines.next();
      if (line.done) {
        throw new Error('Peer closed');
      }
      const value: unknown = JSON.parse(line.value);
      return value;
    },
  };
};
