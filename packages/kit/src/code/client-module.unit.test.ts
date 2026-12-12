import type { RunView, ZedflowClient } from '@zf/client';
import { bindSdkModules } from '@zf/tools';
import { test, expect, vi } from 'vite-plus/test';
import { createProjectModule } from './client-module.ts';

const current: RunView = {
  projectId: 'p',
  runId: 'child',
  machineId: 'test',
  status: 'waiting',
  live: false,
  interactive: true,
  state: 'ready',
  version: 4,
  data: {},
  events: ['GO'],
};
const host = (subscribe: ZedflowClient['subscribe']): ZedflowClient => ({
  projects: async () => [],
  machines: async () => [],
  runs: async () => ({ items: [current] }),
  read: async () => current,
  subscribe,
});
const operation = (client: ZedflowClient) => {
  const binding = bindSdkModules({
    zedflow: createProjectModule(client, { projectId: 'p', runIds: ['child'] }),
  });
  const call = binding.calls.find(({ name }) =>
    Buffer.from(name.slice('__zf_sdk_'.length), 'hex').toString().includes('waitFor'),
  );
  if (!call) {
    throw new Error('Missing waitFor');
  }
  return (signal: AbortSignal) =>
    call.execute([{ runId: 'child', status: 'waiting', timeoutMs: 100 }], { signal });
};

test('releases synchronous first matches and delayed subscriptions after abort', async () => {
  const stop = vi.fn();
  const first = operation(
    host(async (_, notify) => {
      notify({ type: 'snapshot', view: current });
      return stop;
    }),
  );
  await first(new AbortController().signal);
  expect(stop).toHaveBeenCalledOnce();
  const controller = new AbortController();
  let resolve: ((stop: () => void) => void) | undefined;
  const release = new Promise<() => void>((ready) => {
    resolve = ready;
  });
  const paused = operation(host(() => release))(controller.signal);
  controller.abort();
  await expect(paused).rejects.toThrow();
  resolve?.(stop);
  await release;
  expect(stop).toHaveBeenCalledTimes(2);
});

test('publishes the actual read, wait and event declarations without leaking host properties', () => {
  const client = {
    ...host(async () => () => {}),
    send: async () => ({ status: 'applied' as const, persisted: true }),
  };
  const zedflow = createProjectModule(client, {
    projectId: 'private-id',
    runIds: ['child'],
    commands: { child: ['GO'] },
  });
  const sdk = bindSdkModules({ zedflow });
  expect(sdk.declaration).not.toContain('private-id');
  expect(sdk.describe('zedflow.runs.read')).toContain('data: { [key: string]: unknown; }');
  expect(sdk.describe('zedflow.runs.read')).toContain('events: Array<string>');
  expect(sdk.describe('zedflow.runs.waitFor')).toContain('timeoutMs: number');
  expect(sdk.describe('zedflow.runs.send')).toContain('type: string');
  expect(sdk.describe('zedflow.runs.send')).toContain('persisted: boolean');
});
