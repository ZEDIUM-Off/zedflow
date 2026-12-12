import { describe, expect, test } from 'vite-plus/test';
import { modelCatalogSchema } from './model-policy.ts';
import { parseZedflowConfig } from './zedflow-config.ts';

describe('model policy config', () => {
  test('accepts typed defaults and allowlists at global/project and machine scopes', () => {
    expect(
      parseZedflowConfig({
        defaultModel: { provider: 'local', id: 'chat' },
        modelSelection: 'selectable',
        modelCatalog: { providers: ['local'], models: ['local/org/chat'], disabled: ['local/old'] },
        machineConfigs: { agent: { defaultModel: 'local/agent', modelSelection: 'fixed' } },
      }),
    ).toMatchObject({ defaultModel: { provider: 'local', id: 'chat' } });
    expect(modelCatalogSchema.parse({ providers: [], models: [], disabled: [] })).toEqual({
      providers: [],
      models: [],
      disabled: [],
    });
  });

  test('rejects malformed catalog settings and unknown policy fields', () => {
    for (const config of [
      { models: ['missing-provider'] },
      { models: ['local/'] },
      { providers: [' '] },
      { disabled: [''] },
      { credentials: 'not-public' },
    ]) {
      expect(modelCatalogSchema.safeParse(config).success).toBe(false);
    }
    expect(() => parseZedflowConfig({ modelSelection: 'locked' })).toThrow();
  });
});
