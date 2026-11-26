import { describe, expect, test } from 'vite-plus/test';
import {
  fillTemplate,
  renderBasicWorkflowIndex,
  renderBasicWorkflowMachine,
  renderBasicWorkflowTest,
} from './basic-workflow.ts';

describe('basic-workflow template', () => {
  test('renders native XState v6 machine, index, and test sources', () => {
    const ctx = {
      id: 'hello-flow',
      version: '0.1.0',
      description: 'Hello workflow',
      packageName: '@zf/machine-hello-flow',
    };
    expect(fillTemplate('__ID__@__VERSION__', ctx)).toBe('hello-flow@0.1.0');
    expect(renderBasicWorkflowMachine(ctx)).toContain("id: 'hello-flow'");
    expect(renderBasicWorkflowMachine(ctx)).toContain('setup({');
    expect(renderBasicWorkflowIndex(ctx)).toContain('defineMachinePackage');
    expect(renderBasicWorkflowTest(ctx)).toContain('MachineTestHarness');
  });
});
