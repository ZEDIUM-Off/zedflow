import { describe, expect, test } from 'vite-plus/test';
import {
  renderAgentMachine,
  renderAgentMachineIndex,
  renderAgentMachineTest,
} from './agent-machine.ts';

describe('agent-machine template', () => {
  test('renders native XState v6 tool-loop agent machine, index, and test sources', () => {
    const ctx = {
      id: 'code-agent',
      version: '0.2.0',
      description: 'Agent loop',
      packageName: '@zf/machine-code-agent',
    };
    const machineSource = renderAgentMachine(ctx);
    expect(machineSource).toContain("id: 'code-agent'");
    expect(machineSource).toContain("src: 'modelCall'");
    expect(machineSource).toContain("src: 'toolCall'");
    expect(renderAgentMachineIndex(ctx)).toContain('defineMachinePackage');
    expect(renderAgentMachineTest(ctx)).toContain('createFakeKitActors');
  });
});
