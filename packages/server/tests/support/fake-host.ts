import type { RunTarget, RunUpdate, RunView, ZedflowClient } from '@zf/client';

export const target = { projectId: 'project', runId: 'run' };
export interface FakeState {
  version: number;
  readonly readers: Set<(update: RunUpdate) => void>;
  readonly calls: string[];
}
export const snapshot = (version = 0): RunView => ({
  ...target,
  machineId: 'counter',
  version,
  status: 'running',
  live: true,
  interactive: true,
  state: 'ready',
  data: { count: version },
  events: ['ADD'],
  contract: { id: 'counter', version: 1, events: { ADD: { type: 'object' } }, queries: ['count'] },
});
export const authorize = (value: { projectId: string; runId?: string }): void => {
  if (
    value.projectId !== target.projectId ||
    (value.runId !== undefined && value.runId !== target.runId)
  ) {
    throw new Error('Forbidden: /private/host/secret');
  }
};
export const publish = (state: FakeState, update?: RunUpdate): void => {
  state.version += 1;
  for (const receive of state.readers) {
    receive(update ?? { type: 'snapshot', view: snapshot(state.version) });
  }
};
export const createFakeHost = (writable = true): { host: ZedflowClient; state: FakeState } => {
  const state: FakeState = { version: 0, readers: new Set(), calls: [] };
  return { host: { ...readOnlyHost(state), ...(writable ? mutations(state) : {}) }, state };
};
const readOnlyHost = (state: FakeState): ZedflowClient => ({
  projects: async () => [{ id: 'project', name: 'Scoped fake' }],
  machines: async (value) => {
    authorize(value);
    return [{ id: 'counter' }];
  },
  runs: async (value) => {
    authorize(value);
    return { items: [runInfo()] };
  },
  read: async (value) => {
    authorize(value);
    state.calls.push('read');
    return snapshot(state.version);
  },
  subscribe: async (value: RunTarget, receive) => {
    authorize(value);
    state.calls.push('subscribe');
    state.readers.add(receive);
    receive({ type: 'snapshot', view: snapshot(state.version) });
    return () => {
      state.readers.delete(receive);
    };
  },
});
const mutations = (state: FakeState): Partial<ZedflowClient> => ({
  check: async (value) => {
    authorize(value);
    return { status: value.event.type === 'ADD' ? 'accepted' : 'unhandled' };
  },
  query: async (value) => {
    authorize(value);
    if (value.name !== 'count') {
      throw new Error('Unknown query');
    }
    return { items: [state.version] };
  },
  send: async (value) => {
    authorize(value);
    validateEvent(value.event);
    state.calls.push(value.requestId);
    publish(state);
    return { status: 'applied', persisted: true };
  },
  start: async (value) => {
    authorize(value);
    state.calls.push('start');
    return runInfo();
  },
  resume: async (value) => {
    authorize(value);
    state.calls.push('resume');
    return runInfo();
  },
});
export const runInfo = (): Omit<RunView, 'version' | 'state' | 'data' | 'events' | 'contract'> => ({
  ...target,
  machineId: 'counter',
  status: 'running',
  live: true,
  interactive: true,
});

const validateEvent = (event: Readonly<Record<string, unknown>>): void => {
  if (event['type'] !== 'ADD' || Object.keys(event).length !== 1) {
    throw new Error('Invalid event');
  }
};
