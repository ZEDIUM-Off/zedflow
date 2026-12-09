import { agentMachine } from '@zf/machines';
import { createReadTool } from '@zf/tools';
import { describe, expect, test } from 'vite-plus/test';
import { prepareRuntimeMachine } from './runtime-machine.ts';

describe('prepareRuntimeMachine', () => {
  test('instantiates declared logic and selects only its attached tools', () => {
    const read = createReadTool(process.cwd());
    const logic = agentMachine.configure({ tools: [read] });
    const entry = {
      id: 'configured',
      version: '0.0.0',
      description: '',
      scope: 'project' as const,
      tags: [],
      source: 'fixture.ts',
      logic,
    };
    expect(prepareRuntimeMachine(entry, {}, undefined)).toMatchObject({ logic, tools: [read] });
    expect(prepareRuntimeMachine(entry, {}, undefined).configSchema?.safeParse({}).success).toBe(
      true,
    );
    expect(prepareRuntimeMachine(entry, {}, '')).toMatchObject({ logic, tools: [] });
  });
});
