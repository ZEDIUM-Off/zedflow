import { agentMachine } from '@zf/machines';
import { createReadTool, createWriteTool } from '@zf/tools';
import { createMachine } from 'xstate';
import { describe, expect, test } from 'vite-plus/test';
import { collectMachineTools, readMachineTools, selectMachineTools } from './machine-tools.ts';

describe('machine tools', () => {
  test('rejects conflicting names across children but deduplicates shared tool instances', () => {
    const read = createReadTool(process.cwd());
    const child = agentMachine.configure({ tools: [read] });
    const shared = agentMachine.configure({ tools: [read] });
    const parent = createMachine({ id: 'parent' }).provide({ actors: { child, shared } });
    expect(collectMachineTools(parent)).toEqual([read]);
    const conflicting = agentMachine.configure({ tools: [createReadTool(process.cwd())] });
    expect(() => collectMachineTools(parent.provide({ actors: { conflicting } }))).toThrow(
      /Conflicting declared tools named "read"/,
    );
    expect(() => selectMachineTools([read, createReadTool(process.cwd())], '')).toThrow(
      /different tool instances/,
    );
  });

  test('collects only declared tools recursively and narrows them without implicit builtins', () => {
    const read = createReadTool(process.cwd());
    const write = createWriteTool(process.cwd());
    const child = agentMachine.configure({ tools: [read, write] });
    const parent = createMachine({ id: 'parent' }).provide({ actors: { child, shared: child } });
    expect(readMachineTools(parent)).toEqual([]);
    expect(collectMachineTools(parent)).toEqual([read, write]);
    expect(selectMachineTools([read, read, write], undefined)).toEqual([read, write]);
    expect(selectMachineTools([read, write], ' read ')).toEqual([read]);
    expect(selectMachineTools([read, write], '')).toEqual([]);
    expect(() => selectMachineTools([read], 'bash')).toThrow(/Unknown declared tool/);
  });
});
