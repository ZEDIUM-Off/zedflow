import { describe, expect, test } from 'vite-plus/test';
import { agentTurnConfigSchema, parseAgentTurnConfig, thinkingLevelSchema } from './config.ts';

describe('agent-turn config schema', () => {
  test('parses valid config with defaults', () => {
    const parsed = parseAgentTurnConfig({ model: { provider: 'openai', id: 'gpt-4o' } });
    expect(parsed.model).toEqual({ provider: 'openai', id: 'gpt-4o' });
    expect(parsed.maxSteps).toBe(8);
    expect(parsed.thinking).toBeUndefined();
  });

  test('parses explicit thinking, tools, systemPrompt, maxSteps, and maxChars', () => {
    const parsed = parseAgentTurnConfig({
      model: { provider: 'anthropic', id: 'claude-sonnet' },
      thinking: 'high',
      systemPrompt: 'Be concise.',
      tools: ['read', 'grep'],
      maxSteps: 4,
      maxChars: 8000,
    });
    expect(parsed.thinking).toBe('high');
    expect(parsed.tools).toEqual(['read', 'grep']);
    expect(parsed.maxSteps).toBe(4);
    expect(parsed.maxChars).toBe(8000);
  });

  test('rejects invalid model refs, negative maxSteps, and unknown keys', () => {
    expect(() => parseAgentTurnConfig({ model: { provider: '', id: 'm' } })).toThrow();
    expect(() =>
      parseAgentTurnConfig({ model: { provider: 'p', id: 'm' }, maxSteps: 0 }),
    ).toThrow();
    expect(() =>
      agentTurnConfigSchema.parse({ model: { provider: 'p', id: 'm' }, extra: true }),
    ).toThrow();
  });

  test('validates all thinking levels', () => {
    for (const level of ['off', 'minimal', 'low', 'medium', 'high', 'xhigh']) {
      expect(thinkingLevelSchema.parse(level)).toBe(level);
    }
    expect(() => thinkingLevelSchema.parse('ultra')).toThrow();
  });
});
