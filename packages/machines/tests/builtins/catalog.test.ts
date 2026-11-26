import {
  agentPackage,
  agentTurnPackage,
  createAgentMachine,
  createAgentTurnMachine,
  getBuiltinMachine,
  listBuiltinMachines,
  parseAgentConfig,
  parseAgentTurnConfig,
} from '@zf/machines';
import { describe, expect, test } from 'vite-plus/test';

describe('@zf/machines built-in catalog', () => {
  test('listBuiltinMachines returns exactly agent and agent-turn descriptors', () => {
    const builtins = listBuiltinMachines();
    expect(builtins.map((item) => item.id)).toEqual(['agent', 'agent-turn']);
    expect(builtins.every((item) => item.description.length > 0)).toBe(true);
    expect(builtins.every((item) => item.version === '0.1.0')).toBe(true);
  });

  test('getBuiltinMachine looks up descriptors and returns undefined for unknown ids', () => {
    const agent = getBuiltinMachine('agent');
    const turn = getBuiltinMachine('agent-turn');
    expect(agent?.machinePackage).toBe(agentPackage);
    expect(turn?.machinePackage).toBe(agentTurnPackage);
    expect(getBuiltinMachine('nonexistent')).toBeUndefined();
  });

  test('re-exports usable agent and agent-turn packages, factories, and config parsers', () => {
    const agentLogic = agentPackage.createLogic(undefined);
    const turnLogic = agentTurnPackage.createLogic(undefined);
    expect(agentLogic.id).toBe('agent');
    expect(turnLogic.id).toBe('agent-turn');
    expect(createAgentMachine().id).toBe('agent');
    expect(createAgentTurnMachine().id).toBe('agent-turn');
    expect(parseAgentConfig({ model: { provider: 'openai', id: 'gpt-4o' } }).tools).toEqual([
      'coding',
    ]);
    expect(parseAgentTurnConfig({ model: { provider: 'openai', id: 'gpt-4o' } }).maxSteps).toBe(8);
  });
});
