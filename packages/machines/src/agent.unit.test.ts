import { expect, test } from 'vite-plus/test';
import { agentMachine, agentPackage, agentClientDefinition } from '@zf/machines/agent';
import { agentMachine as legacyMachine, agentPackage as legacyPackage } from './zf-agent.ts';

test('canonical agent subpath shares the legacy agent definition without a wrapper machine', () => {
  expect(agentMachine).toBe(legacyMachine);
  expect(agentPackage).toBe(legacyPackage);
  expect(agentMachine.client).toBe(agentClientDefinition);
});
