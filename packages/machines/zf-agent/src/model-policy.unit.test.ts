import { describe, expect, test } from 'vite-plus/test';
import { modelReferenceKey, type ModelCatalog } from '@zf/ai';
import { createInitialAgentContext } from './helpers.ts';
import { AgentModelPolicy } from './model-policy.ts';

const catalog: ModelCatalog = {
  list: () => [],
  listProviders: () => [],
  resolve: (ref) => {
    const key = modelReferenceKey(ref);
    if (key !== 'local/a' && key !== 'local/b') {
      throw new Error('Unavailable');
    }
    return { provider: 'local', id: key.slice(6), name: key, type: 'chat', enabled: true };
  },
};

describe('AgentModelPolicy', () => {
  test('intersects live availability, definition restrictions, and persisted run restrictions', () => {
    const policy = new AgentModelPolicy({ catalog, modelCatalog: { providers: ['local'] } });
    const context = createInitialAgentContext({
      model: 'local/a',
      modelCatalog: { models: ['local/a'] },
    });
    expect(policy.accepts(context, 'local/a')).toBe(true);
    expect(policy.accepts(context, 'local/b')).toBe(false);
    expect(policy.accepts(context, 'unknown/a')).toBe(false);
    expect(() => policy.validate('local/missing')).toThrow('Unavailable');
  });

  test('fixed definition selection cannot be relaxed by invocation input', () => {
    const policy = new AgentModelPolicy({ catalog, modelSelection: 'fixed' });
    const context = createInitialAgentContext({ model: 'local/a', modelSelection: 'selectable' });
    expect(policy.accepts(context, 'local/b')).toBe(false);
    expect(policy.accepts(context, { provider: 'local', id: 'a' })).toBe(true);
    const fixed = new AgentModelPolicy({ modelSelection: 'fixed' });
    expect(fixed.accepts(context, { provider: 'local', id: 'a' })).toBe(true);
  });

  test('preserves no-policy selection and invokes an additional host validator', () => {
    const context = createInitialAgentContext({ model: 'legacy' });
    expect(new AgentModelPolicy({}).accepts(context, 'another-legacy')).toBe(true);
    const policy = new AgentModelPolicy({
      validateModel: () => {
        throw new Error('denied');
      },
    });
    expect(policy.accepts(context, 'local/a')).toBe(false);
  });
});
