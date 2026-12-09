import { describe, expect, test } from 'vite-plus/test';
import { getBuiltinMachine, listBuiltinMachines } from './builtins.ts';

describe('built-in machine catalog', () => {
  test('lists single built-in machine ["agent"]', () => {
    const entries = listBuiltinMachines();
    expect(entries.map((entry) => entry.id)).toEqual(['agent']);
  });

  test('returns defensive copies from listBuiltinMachines', () => {
    const first = listBuiltinMachines();
    const second = listBuiltinMachines();
    expect(first).not.toBe(second);
    expect(first).toEqual(second);
  });

  test('resolves agent descriptor by id with @zf/machines/zf-agent packageName', () => {
    const agent = getBuiltinMachine('agent');
    expect(agent).toBeDefined();
    expect(agent?.packageName).toBe('@zf/machines/zf-agent');
    expect(agent?.version).toBe('0.1.0');
    expect(agent?.machinePackage.id).toBe('agent');
    expect(agent?.machine.id).toBe('agent');
    expect(agent?.machine.configure({ autoStop: true }).agentConfig.autoStop).toBe(true);
  });

  test('returns undefined for removed or unknown built-in machine ids', () => {
    expect(getBuiltinMachine('agent-turn')).toBeUndefined();
    expect(getBuiltinMachine('coding-agent')).toBeUndefined();
    expect(getBuiltinMachine('')).toBeUndefined();
  });
});
