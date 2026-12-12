import { createMachine } from 'xstate';
import { expect, test } from 'vite-plus/test';
import { describeGraph, describeStructure } from './structure.ts';

const logic = createMachine({
  id: 'job',
  initial: 'active',
  states: {
    active: { tags: ['busy'], on: { CLOSE: { target: 'done' } } },
    done: { type: 'final' },
  },
});

test('shares the structural extraction, not caller mutations or private snapshot values', () => {
  const first = describeGraph(logic).graph;
  expect(first?.initial).toBe('active');
  expect(first?.transitions).toContainEqual({ event: 'CLOSE', source: 'active', target: 'done' });
  if (first) {
    Object.assign(first, { initial: 'changed' });
  }
  expect(describeGraph(logic).graph?.initial).toBe('active');
  const info = describeStructure(logic, {
    value: 'active',
    context: { private: 'text' },
    children: { worker: { snapshot: 'sensitive' } },
    timers: { t: { event: 'sensitive' } },
  });
  expect(info).toEqual({ nodes: ['active'], tags: ['busy'], children: ['worker'], timerCount: 1 });
});

test('an unavailable definition cannot invent nodes or tags in a historical snapshot', () => {
  expect(describeStructure(undefined, { value: 'missing' })).toEqual({
    nodes: [],
    tags: [],
    children: [],
  });
  expect(describeStructure(logic, { value: 'missing' })).toEqual({
    nodes: [],
    tags: [],
    children: [],
  });
});
