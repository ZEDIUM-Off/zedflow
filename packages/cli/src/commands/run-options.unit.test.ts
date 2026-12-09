import { createMachine } from 'xstate';
import { z } from 'zod';
import { describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { buildCliOverrides, buildMachineInput, parseModelFlag } from './run-options.ts';

describe('run options', () => {
  test('combines JSON, --set and dedicated flags with dedicated flags taking precedence', () => {
    const flags = parseCliArgs([
      'run',
      'agent',
      '--set',
      'maxTurns=2',
      '--config',
      '{"maxTurns":3}',
      '--model',
      'openai/test',
      '--thinking',
      'high',
    ]).flags;
    expect(buildCliOverrides(flags)).toEqual({
      maxTurns: 3,
      model: { provider: 'openai', id: 'test' },
      thinking: 'high',
    });
    expect(() => buildCliOverrides(parseCliArgs(['run', '--config', '[]']).flags)).toThrow(
      /JSON object/,
    );
    expect(() => parseModelFlag('/empty')).toThrow(/Invalid --model/);
  });

  test('passes resolved config, selected tools and input prompt to fresh machines', () => {
    const env = {
      config: { maxTurns: 2, durable: { mode: 'durable' }, auth: {}, authProfile: 'work' },
      tools: [],
      logic: createMachine({}),
      ephemeral: true,
      runsDir: 'unused',
    };
    expect(buildMachineInput(env, parseCliArgs(['run', '--prompt', 'hello']).flags)).toEqual({
      maxTurns: 2,
      tools: [],
      prompt: 'hello',
    });
    expect(buildMachineInput(env, parseCliArgs(['run']).flags)).not.toHaveProperty('prompt');
    expect(
      buildMachineInput(
        {
          ...env,
          config: { count: 3, model: 'openai/test', thinking: 'high', authProfile: 'work' },
          configSchema: z.object({ count: z.number() }).strict(),
        },
        parseCliArgs(['run']).flags,
      ),
    ).toEqual({ count: 3, tools: [] });
  });
});
