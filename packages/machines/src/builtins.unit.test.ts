import { describe, expect, test } from 'vite-plus/test';
import { getBuiltinMachine, listBuiltinMachines } from './builtins.ts';

describe('built-in machine catalog', () => {
  test('lists built-in machines in canonical order ["agent", "agent-turn"]', () => {
    const entries = listBuiltinMachines();
    expect(entries.map((entry) => entry.id)).toEqual(['agent', 'agent-turn']);
  });

  test('returns defensive copies from listBuiltinMachines', () => {
    const first = listBuiltinMachines();
    const second = listBuiltinMachines();
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
  });

  test('resolves agent descriptor by id with package metadata', () => {
    const agent = getBuiltinMachine('agent');
    expect(agent).toBeDefined();
    expect(agent?.packageName).toBe('@zf/machine-agent');
    expect(agent?.version).toBe('0.1.0');
    expect(agent?.machinePackage.id).toBe('agent');
  });

  test('resolves agent-turn descriptor by id with package metadata', () => {
    const turn = getBuiltinMachine('agent-turn');
    expect(turn).toBeDefined();
    expect(turn?.packageName).toBe('@zf/machine-agent-turn');
    expect(turn?.version).toBe('0.1.0');
    expect(turn?.machinePackage.id).toBe('agent-turn');
  });

  test('returns undefined for unknown built-in machine ids', () => {
    expect(getBuiltinMachine('coding-agent')).toBeUndefined();
    expect(getBuiltinMachine('')).toBeUndefined();
  });
});
