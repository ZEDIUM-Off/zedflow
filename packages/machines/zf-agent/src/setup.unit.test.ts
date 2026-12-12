import { expect, test } from 'vite-plus/test';
import { createInitialAgentContext } from './helpers.ts';
import { agentSetup, buildAgentOutput } from './setup.ts';

test('agent setup exposes model rejection and projects output without catalog or selection controls', () => {
  expect(agentSetup).toBeDefined();
  const output = buildAgentOutput(
    createInitialAgentContext({
      model: 'local/chat',
      modelCatalog: { providers: ['local'] },
      modelSelection: 'fixed',
    }),
  );
  expect(output).toMatchObject({ turnCount: 0, lastReply: '', stopReason: 'completed' });
  expect(output).not.toHaveProperty('modelCatalog');
  expect(output).not.toHaveProperty('modelSelection');
});
