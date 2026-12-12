import type { ZedflowClient } from '@zf/client';
import { chmod } from 'node:fs/promises';
import { createConnection, createServer, type Server, type Socket } from 'node:net';
import { limitsFor, type Limits, type ServerHandle, type TransportOptions } from './options.ts';
import { connectStreams, type RemoteZedflowClient } from './streams.ts';
import { ServerPeer } from './server-peer.ts';
import { checkPrivateDirectory, checkPrivateSocket } from './unix-security.ts';
import { RequestBudget } from './request-budget.ts';
import { Wire } from './wire.ts';

export const listenUnix = async (
  path: string,
  host: ZedflowClient,
  options?: TransportOptions,
): Promise<ServerHandle> => {
  const limits = limitsFor(options);
  await checkPrivateDirectory(path);
  const listener = new UnixListener(host, limits);
  await listener.listen(path);
  return listener;
};

export const connectUnix = async (
  path: string,
  options?: TransportOptions,
): Promise<RemoteZedflowClient> => {
  const limits = limitsFor(options);
  await checkPrivateSocket(path);
  const socket = await openSocket(path, limits.timeoutMs);
  return connectStreams(socket, socket, options);
};

const openSocket = (path: string, timeoutMs: number): Promise<Socket> =>
  new Promise((resolve, reject) => {
    const socket = createConnection(path);
    const timer = setTimeout(
      () => socket.destroy(new Error('Unix connection timed out')),
      timeoutMs,
    );
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('error', (error) => {
      clearTimeout(timer);
      socket.destroy();
      reject(error);
    });
  });

class UnixListener implements ServerHandle {
  readonly #server: Server;
  readonly #wires = new Set<Wire>();
  #closing = false;
  #resolveClosed: () => void = () => {};
  public readonly closed = new Promise<void>((resolve) => {
    this.#resolveClosed = resolve;
  });

  public constructor(host: ZedflowClient, limits: Limits) {
    const budget = new RequestBudget(limits.maxPending);
    this.#server = createServer((socket) => {
      const wire = new Wire(socket, socket, limits);
      this.#wires.add(wire);
      new ServerPeer(host, wire, limits, budget);
      void wire.closed.then(() => this.#wires.delete(wire));
    });
    this.#server.maxConnections = limits.maxConnections;
    this.#server.on('close', () => this.#resolveClosed());
    this.#server.on('error', () => {
      void this.close();
    });
  }
  public async listen(path: string): Promise<void> {
    try {
      await new Promise<void>((resolve, reject) => {
        this.#server.once('error', reject);
        this.#server.listen(path, () => {
          this.#server.off('error', reject);
          resolve();
        });
      });
      await chmod(path, 0o600);
    } catch (error) {
      await this.close();
      throw error;
    }
  }
  public readonly close = (): Promise<void> => {
    if (!this.#closing) {
      this.#closing = true;
      for (const wire of this.#wires) {
        wire.close();
      }
      this.#server.close(() => this.#resolveClosed());
    }
    return this.closed;
  };
}
