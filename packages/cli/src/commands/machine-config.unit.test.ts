import { ModelRegistry, RegistryModelCatalog } from '@zf/ai';
import { defineConfig } from '@zf/config';
import { defineMachinePackage } from '@zf/kit';
import { agentMachine } from '@zf/machines';
import { createMachine, type AnyActorLogic } from 'xstate';
import { z } from 'zod';
import { describe, expect, test } from 'vite-plus/test';
import { isMachinePackage } from '../loader/ts-loader.ts';
import type { DiscoveredMachine } from '../discovery/catalog.ts';
import {
  bindMachineCatalog,
  instantiateMachine,
  parseMachineConfig,
  readMachineConfigContract,
} from './machine-config.ts';

const entry = (logic: AnyActorLogic = createMachine({ id: 'plain' })): DiscoveredMachine => ({
  id: 'plain',
  version: '0.0.0',
  description: '',
  scope: 'project',
  tags: [],
  source: 'fixture.ts',
  logic,
});

describe('machine config contracts', () => {
  test('reads configured agent defaults and validates machine values, excluding harness sections', () => {
    const configured = { ...entry(), logic: agentMachine.configure({ maxTurns: 3 }) };
    expect(readMachineConfigContract(configured)?.defaults['maxTurns']).toBe(3);
    expect(
      parseMachineConfig(configured, { maxTurns: 5, durable: { mode: 'durable' } }),
    ).toMatchObject({ maxTurns: 5 });
    expect(() => parseMachineConfig(configured, { maxTurns: -1 })).toThrow(/maxTurns/);
    expect(parseMachineConfig(configured, { unknown: true })).not.toHaveProperty('unknown');
  });

  test('filters shared and harness keys before validating strict custom config schemas', () => {
    const schema = z.object({ count: z.number().positive().default(2) }).strict();
    const custom = entry(Object.assign(createMachine({ id: 'custom' }), { configSchema: schema }));
    expect(readMachineConfigContract(custom)?.defaults).toEqual({ count: 2 });
    expect(
      parseMachineConfig(custom, {
        count: 4,
        model: 'openai/test',
        thinking: 'high',
        durable: {},
        auth: {},
        authProfile: 'work',
      }),
    ).toEqual({ count: 4 });
    expect(() => parseMachineConfig(custom, { count: -1 })).toThrow(/count/);
  });

  test('instantiates packages with validated config and leaves raw machines untouched', () => {
    const machine = createMachine({ id: 'pkg' });
    const pkg = defineMachinePackage({
      id: 'pkg',
      description: 'Test',
      config: defineConfig({ schema: z.object({ count: z.number().default(2) }) }),
      createLogic: () => machine,
    });
    if (!isMachinePackage(pkg)) {
      throw new Error('Expected machine package');
    }
    expect(instantiateMachine({ ...entry(), machinePackage: pkg }, {})).toBe(machine);
    expect(instantiateMachine(entry(machine), {})).toBe(machine);
    expect(parseMachineConfig(entry(machine), { count: 1 })).toEqual({ count: 1 });
    expect(readMachineConfigContract(undefined)).toBeUndefined();
    const { logic: _logic, ...missing } = entry();
    expect(() => instantiateMachine(missing, {})).toThrow(/no logic/);
  });
});

test('catalog binding terminates recursive graphs and preserves unchanged identity', () => {
  const catalog = new RegistryModelCatalog(new ModelRegistry({ includeBuiltins: false }));
  const machine = createMachine({ id: 'recursive' });
  machine.sources.actors['self'] = machine;
  expect(bindMachineCatalog(machine, catalog)).toBe(machine);
  expect(bindMachineCatalog(machine, undefined)).toBe(machine);
});

test('catalog binding reuses narrowed shared children and recognizes explicit definition models', () => {
  const catalog = new RegistryModelCatalog(new ModelRegistry({ includeBuiltins: false }));
  const agent = agentMachine.configure({ model: 'local/a' });
  const parent = createMachine({ id: 'parent' }).provide({
    actors: { first: agent, second: agent },
  });
  const bound = bindMachineCatalog(parent, catalog);
  expect(bound).not.toBe(parent);
  if (!('sources' in bound)) {
    throw new Error('Expected machine');
  }
  const sources = (bound as typeof parent).sources.actors;
  expect(sources['first']).not.toBe(agent);
  expect(sources['first']).toBe(sources['second']);
  expect(readMachineConfigContract(entry(agent))?.modelExplicit).toBe(true);
  expect(readMachineConfigContract(entry(agentMachine))?.modelExplicit).toBe(false);
});

test('catalog binding intersects explicit agent catalogs with the host catalog', () => {
  const explicit = new RegistryModelCatalog(
    new ModelRegistry({
      includeBuiltins: false,
      globalConfig: { providers: { local: { models: [{ id: 'a' }, { id: 'b' }] } } },
    }),
  );
  const host = new RegistryModelCatalog(
    new ModelRegistry({
      includeBuiltins: false,
      globalConfig: { providers: { local: { models: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] } } },
    }),
    { disabled: ['local/b'] },
  );
  const agent = agentMachine.configure({ model: 'local/a', catalog: explicit });

  const bound = bindMachineCatalog(agent, host) as typeof agent;
  expect(bound).not.toBe(agent);
  expect(bound.modelCatalog?.resolve('local/a').enabled).toBe(true);
  expect(() => bound.modelCatalog?.resolve('local/b')).toThrow('disabled');
  expect(() => bound.modelCatalog?.resolve('local/c')).toThrow('disabled');
});
