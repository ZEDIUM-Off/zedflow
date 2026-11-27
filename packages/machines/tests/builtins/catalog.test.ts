import {
  agentPackage,
  createAgentMachine,
  getBuiltinMachine,
  listBuiltinMachines,
  parseAgentConfig,
} from '@zf/machines';
import {
  agentPackage as subpathAgentPackage,
  createAgentMachine as subpathCreateAgentMachine,
  parseAgentConfig as subpathParseAgentConfig,
} from '@zf/machines/zf-agent';
import { describe, expect, test } from 'vite-plus/test';

describe('@zf/machines built-in catalog', () => {
  test('listBuiltinMachines returns only the agent descriptor backed by @zf/machines/zf-agent', () => {
    const builtins = listBuiltinMachines();
    expect(builtins.map((item) => item.id)).toEqual(['agent']);
    expect(builtins[0]?.packageName).toBe('@zf/machines/zf-agent');
    expect(builtins[0]?.description.length).toBeGreaterThan(0);
    expect(builtins[0]?.version).toBe('0.1.0');
  });

  test('getBuiltinMachine resolves agent and returns undefined for unknown ids', () => {
    const agent = getBuiltinMachine('agent');
    expect(agent?.machinePackage).toBe(agentPackage);
    expect(getBuiltinMachine('agent-turn')).toBeUndefined();
    expect(getBuiltinMachine('nonexistent')).toBeUndefined();
  });

  test('supports importing usable agent exports from both @zf/machines and @zf/machines/zf-agent', () => {
    expect(subpathAgentPackage).toBe(agentPackage);
    expect(subpathAgentPackage.createLogic(undefined).id).toBe('agent');
    expect(createAgentMachine().id).toBe('agent');
    expect(subpathCreateAgentMachine().id).toBe('agent');
    expect(parseAgentConfig({ model: { provider: 'openai', id: 'gpt-4o' } }).tools).toEqual([
      'coding',
    ]);
    expect(subpathParseAgentConfig({ model: 'openai/gpt-4o' }).maxSteps).toBe(12);
  });
});
