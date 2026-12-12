import { expect, test } from 'vite-plus/test';
import type { RunView, RunUpdate } from '@zf/client';
import { pendingAttachment } from './attachment.ts';
const view: RunView = {
  projectId: 'p',
  runId: 'r',
  machineId: 'm',
  version: 1,
  data: {},
  state: 'open',
  events: [],
  interactive: false,
  live: true,
  status: 'running',
};
const delta: RunUpdate = { type: 'emitted', event: { type: 'text', text: 'early' } };
const initial: RunUpdate = { type: 'snapshot', view };
test('sends an initial snapshot once and drains transient events through reentrant delivery', () => {
  const updates: RunUpdate[] = [];
  const attachment = pendingAttachment((update) => {
    updates.push(update);
    if (updates.length === 1) {
      attachment.push(delta);
    }
  });
  attachment.push(initial);
  const fresh: RunUpdate = { type: 'snapshot', view: { ...view, version: 2 } };
  attachment.push(fresh);
  attachment.open(view);
  attachment.push(delta);
  expect(updates).toEqual([initial, fresh, delta, delta]);
});
test('reports loss instead of quietly dropping early notifications during a slow read', () => {
  const updates: RunUpdate[] = [];
  const attachment = pendingAttachment((update) => updates.push(update));
  for (let i = 0; i < 35; i++) {
    attachment.push(delta);
  }
  attachment.open(view);
  expect(updates.at(-1)).toEqual({ type: 'gap', dropped: 3 });
});
