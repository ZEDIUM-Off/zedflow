import type { RunUpdate, RunView, SendRequest, ZedflowClient } from '@zf/client';

export const target = { projectId: 'project', runId: 'run' };

export const agentView = (): RunView => ({
  ...target,
  machineId: 'assistant',
  status: 'running',
  live: true,
  interactive: true,
  version: 1,
  state: 'idle',
  actorStatus: 'active',
  data: { lastReply: '', turnCount: 0, model: 'fake/one', thinking: 'off', usage: { tokens: 10 } },
  events: ['PROMPT', 'STEER', 'CANCEL', 'RESET', 'SET_MODEL', 'SET_THINKING'],
  contract: {
    id: 'agent',
    version: 1,
    events: Object.fromEntries(
      ['PROMPT', 'STEER', 'CANCEL', 'RESET', 'SET_MODEL', 'SET_THINKING'].map((type) => [type, {}]),
    ),
    queries: ['models', 'history'],
  },
});

interface FakeClient {
  readonly client: ZedflowClient;
  readonly state: {
    view: RunView;
    subscriptions: number;
    disconnects: number;
    sent: SendRequest[];
  };
  readonly listeners: Set<(update: RunUpdate) => void>;
  readonly emit: (update: RunUpdate) => void;
}

const catalog: ZedflowClient['query'] = () =>
  Promise.resolve({
    items: [
      { provider: 'fake', id: 'one', name: 'One' },
      { provider: 'fake', id: 'two', name: 'Two' },
    ],
  });

const publish = (listeners: FakeClient['listeners'], update: RunUpdate): void => {
  for (const receive of listeners) {
    receive(update);
  }
};

export const fakeClient = (initial = agentView()): FakeClient => {
  const listeners = new Set<(update: RunUpdate) => void>();
  const state = { view: initial, subscriptions: 0, disconnects: 0, sent: [] as SendRequest[] };
  const client: ZedflowClient = {
    projects: () => Promise.resolve([{ id: 'project' }]),
    machines: () => Promise.resolve([]),
    runs: () => Promise.resolve({ items: [] }),
    read: () => Promise.resolve(state.view),
    subscribe: (_target, receive) => {
      state.subscriptions += 1;
      listeners.add(receive);
      receive({ type: 'snapshot', view: state.view });
      return Promise.resolve(() => {
        state.disconnects += 1;
        listeners.delete(receive);
      });
    },
    check: () => Promise.resolve({ status: 'accepted' }),
    send: (request) => {
      state.sent.push(request);
      return Promise.resolve({ status: 'applied', persisted: true });
    },
    query: catalog,
  };
  const emit = (update: RunUpdate): void => publish(listeners, update);
  return { client, state, listeners, emit };
};
