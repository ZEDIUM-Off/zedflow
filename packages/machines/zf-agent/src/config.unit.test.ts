import { describe, expect, test } from 'vite-plus/test';
import {
  agentConfigSchema,
  agentModelRefSchema,
  parseAgentConfig,
  thinkingLevelSchema,
} from './config.ts';

describe('agent config schema', () => {
  test('parses valid config with reference defaults', () => {
    const parsed = parseAgentConfig({ model: { provider: 'openai', id: 'gpt-4o' } });
    expect(parsed.model).toEqual({ provider: 'openai', id: 'gpt-4o' });
    expect(parsed.thinking).toBe('off');
    expect(parsed.tools).toEqual(['coding']);
    expect(parsed.maxSteps).toBe(12);
    expect(parsed.maxContextChars).toBe(64_000);
  });

  test('accepts string ModelReference and validates thinking levels', () => {
    const parsed = parseAgentConfig({ model: 'openai/gpt-4o', thinking: 'xhigh' });
    expect(parsed.model).toBe('openai/gpt-4o');
    expect(agentModelRefSchema.parse('anthropic/claude-sonnet')).toBe('anthropic/claude-sonnet');
    expect(thinkingLevelSchema.parse('minimal')).toBe('minimal');
  });

  test('parses explicit thinking, tools, systemPrompt, and limits', () => {
    const parsed = parseAgentConfig({
      model: { provider: 'anthropic', id: 'claude-sonnet' },
      thinking: 'high',
      systemPrompt: 'Focus on tests.',
      tools: ['readonly', 'trace_read'],
      maxSteps: 6,
      maxContextChars: 16_000,
    });
    expect(parsed.thinking).toBe('high');
    expect(parsed.tools).toEqual(['readonly', 'trace_read']);
    expect(parsed.maxSteps).toBe(6);
    expect(parsed.maxContextChars).toBe(16_000);
  });

  test('rejects invalid model refs and non-positive limits', () => {
    expect(() => parseAgentConfig({ model: '' })).toThrow();
    expect(() => parseAgentConfig({ model: { provider: '', id: 'm1' } })).toThrow();
    expect(() => parseAgentConfig({ model: { provider: 'p', id: 'm1' }, maxSteps: 0 })).toThrow();
    expect(() =>
      parseAgentConfig({ model: { provider: 'p', id: 'm1' }, maxContextChars: -10 }),
    ).toThrow();
  });

  test('rejects unknown top-level keys and unsupported thinking levels', () => {
    expect(() =>
      agentConfigSchema.parse({ model: { provider: 'p', id: 'm1' }, unknownKey: 1 }),
    ).toThrow();
    expect(() => thinkingLevelSchema.parse('ultra')).toThrow();
  });
});
