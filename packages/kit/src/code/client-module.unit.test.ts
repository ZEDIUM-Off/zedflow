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
