import { expect, test } from 'vite-plus/test';
import { DurableRunner, openMemoryBackend } from '@zf/durable';
import { createMachine, type InspectionEvent } from 'xstate';

test('run-aware inspection identifies real durable children while preserving legacy inspection', async () => {
  const child = createMachine({
    id: 'child',
    initial: 'done',
    states: { done: { type: 'final' } },
  });
  const parent = createMachine({
    id: 'parent',
    initial: 'open',
    states: {
      open: { invoke: { id: 'child', src: 'child', onDone: { target: 'done' } } },
      done: { type: 'final' },
    },
  }).provide({ actors: { child } });
  const legacy: InspectionEvent[] = [];
  const located: { runId: string; event: InspectionEvent }[] = [];
  const runner = new DurableRunner({
    backend: openMemoryBackend(),
    inspect: (event) => legacy.push(event),
    inspectRun: (runId, event) => located.push({ runId, event }),
  });
  await runner.start({ runId: 'parent', logic: parent });
  const children = await runner.index.childrenOf('parent');
  expect(children).toHaveLength(1);
  expect(new Set(located.map(({ runId }) => runId))).toEqual(
    new Set(['parent', children[0]?.runId]),
  );
  expect(located.map(({ event }) => event)).toEqual(legacy);
  for (const runId of ['parent', children[0]?.runId]) {
    expect(
      located.some((entry) => entry.runId === runId && entry.event.type === '@xstate.actor'),
    ).toBe(true);
  }
});
