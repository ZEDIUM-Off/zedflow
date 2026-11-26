import { describe, expect, test } from 'vite-plus/test';
import { agentConfigSchema, parseAgentConfig } from './config.ts';

describe('agent config schema', () => {
  test('parses valid config with reference defaults', () => {
    const parsed = parseAgentConfig({ model: { provider: 'openai', id: 'gpt-4o' } });
    expect(parsed.model).toEqual({ provider: 'openai', id: 'gpt-4o' });
    expect(parsed.thinking).toBe('off');
    expect(parsed.tools).toEqual(['coding']);
    expect(parsed.maxStepsPerTurn).toBe(12);
    expect(parsed.maxContextChars).toBe(64_000);
  });

  test('parses explicit thinking, tools, systemPrompt, and limits', () => {
    const parsed = parseAgentConfig({
      model: { provider: 'anthropic', id: 'claude-sonnet' },
      thinking: 'high',
      systemPrompt: 'Focus on tests.',
      tools: ['readonly', 'trace_read'],
      maxStepsPerTurn: 6,
      maxContextChars: 16_000,
    });
    expect(parsed.thinking).toBe('high');
    expect(parsed.tools).toEqual(['readonly', 'trace_read']);
    expect(parsed.maxStepsPerTurn).toBe(6);
    expect(parsed.maxContextChars).toBe(16_000);
  });

  test('rejects invalid model refs and non-positive limits', () => {
    expect(() => parseAgentConfig({ model: { provider: '', id: 'm1' } })).toThrow();
    expect(() =>
      parseAgentConfig({ model: { provider: 'p', id: 'm1' }, maxStepsPerTurn: 0 }),
    ).toThrow();
    expect(() =>
      parseAgentConfig({ model: { provider: 'p', id: 'm1' }, maxContextChars: -10 }),
    ).toThrow();
  });

  test('rejects unknown top-level keys', () => {
    expect(() =>
      agentConfigSchema.parse({ model: { provider: 'p', id: 'm1' }, unknownKey: 1 }),
    ).toThrow();
  });
});
