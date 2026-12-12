import { ModelRegistry, RegistryModelCatalog } from '@zf/ai';
import { ConfigValidationError } from '@zf/config';
import { describe, expect, test } from 'vite-plus/test';
import { agentConfigSchema, defaultAgentConfig, parseAgentConfig } from './config.ts';

describe('agentConfigSchema', () => {
  test('provides complete defaults and accepts model references', () => {
    expect(parseAgentConfig({})).toEqual(defaultAgentConfig);
    expect(defaultAgentConfig).toMatchObject({
      model: 'anthropic/claude-sonnet-4-6',
      thinking: 'off',
      systemPrompt: '',
      maxTurns: 12,
      autoStop: false,
      compactionThresholdChars: 64000,
    });
    expect(
      parseAgentConfig({
        model: { provider: 'fake', id: 'chat' },
        thinking: 'xhigh',
        systemPrompt: 'Review',
        maxTurns: 3,
        maxTokens: 10,
        maxCostUsd: 0.1,
        autoStop: true,
        compactionThresholdChars: 50,
      }),
    ).toMatchObject({ maxTokens: 10, autoStop: true });
  });
  test('rejects invalid limits, models, thinking and legacy fields with structured errors', () => {
    for (const config of [
      { model: '' },
      { model: null, defaultModel: 'local/default' },
      { model: { provider: '', id: 'chat' } },
      { thinking: 'ultra' },
      { maxTurns: 0 },
      { maxTurns: 1.5 },
      { maxTokens: -1 },
      { maxCostUsd: Infinity },
      { maxCostUsd: 0 },
      { compactionThresholdChars: 0 },
      { tools: ['coding'] },
      { maxSteps: 3 },
      { unknown: true },
    ]) {
      expect(() => parseAgentConfig(config)).toThrow(ConfigValidationError);
    }
    expect(agentConfigSchema.safeParse({ autoStop: 'yes' }).success).toBe(false);
  });
});

test('defaultModel is an overridable initial choice while fixed selection is opt-in', () => {
  expect(parseAgentConfig({ defaultModel: 'local/default' })).toMatchObject({
    model: 'local/default',
    modelSelection: 'selectable',
  });
  expect(
    parseAgentConfig({
      model: 'local/explicit',
      defaultModel: 'local/default',
      modelSelection: 'fixed',
    }),
  ).toMatchObject({ model: 'local/explicit', modelSelection: 'fixed' });
});

test('the built-in initial selection resolves to a registered chat model without credentials', () => {
  const catalog = new RegistryModelCatalog(new ModelRegistry());
  expect(catalog.resolve(defaultAgentConfig.model)).toMatchObject({ enabled: true, type: 'chat' });
});
