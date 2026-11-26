import { describe, expect, test } from 'vite-plus/test';
import {
  renderClassifierRouterIndex,
  renderClassifierRouterMachine,
  renderClassifierRouterTest,
} from './classifier-router.ts';

describe('classifier-router template', () => {
  test('renders native XState v6 classifyCall router machine, index, and test sources', () => {
    const ctx = {
      id: 'triage-router',
      version: '0.3.0',
      description: 'Triage router',
      packageName: '@zf/machine-triage-router',
    };
    const machineSource = renderClassifierRouterMachine(ctx);
    expect(machineSource).toContain("id: 'triage-router'");
    expect(machineSource).toContain("src: 'classifyCall'");
    expect(renderClassifierRouterIndex(ctx)).toContain('defineMachinePackage');
    expect(renderClassifierRouterTest(ctx)).toContain('classifyResponses');
  });
});
