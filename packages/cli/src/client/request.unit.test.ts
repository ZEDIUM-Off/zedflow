import type { ZedflowClient, RunView } from '@zf/client';
import { expect, test, vi } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { clientRequest } from './request.ts';

const view: RunView = {
  rootId: 'root',
  runId: 'child',
  machineId: 'a',
  version: 4,
  status: 'waiting',
  state: 'pending',
  data: {},
  events: ['GO'],
  live: false,
  interactive: true,
};
const host: ZedflowClient = {
  roots: async () => [{ id: 'root' }],
  machines: async () => [{ id: 'a' }],
  runs: async () => ({ items: [view] }),
  read: async () => view,
  subscribe: async () => () => {},
};

test('requires negotiated operations and never silently falls back to local commands', async () => {
  for (const args of [
    ['auth', 'status'],
    ['projects', 'list'],
    ['runs', 'trace', 'child'],
    ['runs', 'send', 'child'],
    ['run', 'agent'],
    ['config', 'get', 'key'],
  ]) {
    await expect(clientRequest(host, parseCliArgs(args))).rejects.toThrow(/unavailable/i);
  }
});

test('forwards opaque ids and paging', async () => {
  const runs = vi.fn(host.runs);
  const client = { ...host, runs };
  await expect(clientRequest(client, parseCliArgs(['roots', 'list']))).resolves.toEqual({
    roots: [{ id: 'root' }],
  });
  await clientRequest(
    client,
    parseCliArgs([
      'runs',
      'list',
      '--cursor',
      'after',
      '--limit',
      '3',
      '--machine',
      'a',
      '--status',
      'waiting',
    ]),
  );
  expect(runs).toHaveBeenCalledWith({
    rootId: 'root',
    machineId: 'a',
    cursor: 'after',
    limit: 3,
    status: 'waiting',
  });
});

test('forwards startup inputs and command payloads to the same interface', async () => {
  const send = vi.fn(async () => ({ status: 'applied' as const, persisted: true }));
  const start = vi.fn(async () => view);
  const client = { ...host, send, start };
  await clientRequest(
    client,
    parseCliArgs(['--root', 'sample', 'run', 'a', '--input', '{"x":1}', '--request-id', 'start']),
  );
  expect(start).toHaveBeenCalledWith({
    rootId: 'sample',
    machineId: 'a',
    input: { x: 1 },
    requestId: 'start',
  });
  await clientRequest(
    client,
    parseCliArgs([
      'runs',
      'send',
      'child',
      '--event',
      '{"type":"GO","text":"ok"}',
      '--request-id',
      'event',
    ]),
  );
  expect(send).toHaveBeenCalledWith({
    rootId: 'root',
    runId: 'child',
    event: { type: 'GO', text: 'ok' },
    requestId: 'event',
  });
});
