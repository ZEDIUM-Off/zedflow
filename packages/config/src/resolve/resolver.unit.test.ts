import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { ConfigValidationError } from '../schema/errors.ts';
import { ConfigResolver } from './resolver.ts';

const sampleSchema = z.object({
  model: z.object({ provider: z.string(), id: z.string() }),
  thinking: z.enum(['off', 'low', 'medium', 'high']),
  tools: z.array(z.string()),
  maxTurns: z.number().int().positive(),
});

describe('ConfigResolver', () => {
  test('applies all 7 cascade levels in strict precedence order with provenance', () => {
    const resolver = new ConfigResolver();
    const resolved = resolver.resolve({
      schema: sampleSchema,
      machineId: 'agent',
      schemaDefaults: { thinking: 'off', tools: ['read', 'grep'], maxTurns: 4 },
      machineDefaults: { tools: ['read', 'grep', 'bash'], maxTurns: 8 },
      globalSettings: {
        model: { provider: 'openai', id: 'gpt-5' },
        thinking: 'low',
        machines: { agent: { maxTurns: 12 } },
      },
      projectSettings: {
        tools: ['-bash', '+edit'],
        machines: { agent: { thinking: 'medium' } },
      },
      cliOverrides: { thinking: 'high' },
    });
    expect(resolved.value).toEqual({
      model: { provider: 'openai', id: 'gpt-5' },
      thinking: 'high',
      tools: ['read', 'grep', 'edit'],
      maxTurns: 12,
    });
    expect(resolved.provenance['model.provider']?.level).toBe('global-settings');
    expect(resolved.provenance['maxTurns']?.level).toBe('global-machine');
    expect(resolved.provenance['tools']?.level).toBe('project-settings');
    expect(resolved.provenance['thinking']?.level).toBe('cli-override');
  });

  test('attaches field provenance to ConfigValidationError when a layer provides invalid data', () => {
    const resolver = new ConfigResolver();
    try {
      resolver.resolve({
        schema: sampleSchema,
        machineId: 'agent',
        globalSettings: { model: { provider: 'openai', id: 'gpt-5' }, thinking: 'low' },
        projectSettings: {
          tools: ['read'],
          machines: { agent: { maxTurns: -1 } },
        },
        projectSource: '/repo/.zedflow/settings.zf.json',
      });
      expect.unreachable('Expected ConfigValidationError');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      const validation = error as ConfigValidationError;
      expect(validation.issues[0]).toMatchObject({
        path: 'maxTurns',
        scope: 'project',
        file: '/repo/.zedflow/settings.zf.json',
      });
    }
  });
});
