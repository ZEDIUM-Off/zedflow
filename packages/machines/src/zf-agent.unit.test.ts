import { describe, expect, test } from 'vite-plus/test';
import {
  agentConfigSchema,
  agentPackage,
  buildAgentModelCallInput,
  agentMachine,
  createInitialAgentContext,
  parseAgentConfig,
  selectNextAgentToolCall,
} from './zf-agent.ts';

describe('@zf/machines/zf-agent subpath re-exports', () => {
  test('re-exports agentPackage and agentMachine with id "agent"', () => {
    expect(agentPackage.id).toBe('agent');
    expect(agentPackage.version).toBe('0.1.0');
    expect(agentPackage.tags).toEqual(['builtin', 'agent']);
    expect(agentMachine.id).toBe('agent');
  });

  test('re-exports config schema and parser with defaults', () => {
    const parsed = parseAgentConfig({ model: { provider: 'openai', id: 'gpt-4o' } });
    expect(agentMachine.tools).toEqual([]);
    expect(parsed.maxTurns).toBe(12);
    expect(agentConfigSchema.parse({ model: 'openai/gpt-4o' }).thinking).toBe('off');
  });

  test('re-exports turn input helpers usable with initial context', () => {
    const context = {
      ...createInitialAgentContext({ model: { provider: 'fake', id: 'chat' } }),
      toolSpecs: ['read', 'grep', 'find', 'ls'].map((name) => ({
        name,
        description: name,
        parameters: {},
      })),
    };
    const modelInput = buildAgentModelCallInput(context);
    expect(modelInput.request.tools.map((tool) => tool.name)).toEqual(['codemode']);
    expect(selectNextAgentToolCall(context).allowlist).toEqual(['read', 'grep', 'find', 'ls']);
  });
});
