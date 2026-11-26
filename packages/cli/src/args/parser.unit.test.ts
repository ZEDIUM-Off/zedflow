import { describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from './parser.ts';

describe('parseCliArgs', () => {
  test('parses command, positionals, global options, and repeated --set flags', () => {
    const parsed = parseCliArgs([
      '--cwd',
      '/proj',
      '--global-dir=/home/.zedflow',
      'run',
      'agent',
      '--prompt',
      'Hello world',
      '--set',
      'thinking=high',
      '--set=maxSteps=4',
      '--ephemeral',
      '--trace',
      '--json',
      '--max-states',
      '50',
    ]);

    expect(parsed.command).toBe('run');
    expect(parsed.subargs).toEqual(['agent']);
    expect(parsed.flags).toMatchObject({
      cwd: '/proj',
      globalDir: '/home/.zedflow',
      prompt: 'Hello world',
      sets: ['thinking=high', 'maxSteps=4'],
      ephemeral: true,
      trace: true,
      json: true,
      help: false,
      maxStates: 50,
    });
  });

  test('supports -- separator and short -h help flag', () => {
    const helpArgs = parseCliArgs(['-h']);
    expect(helpArgs.flags.help).toBe(true);
    expect(helpArgs.command).toBeUndefined();

    const escaped = parseCliArgs(['config', 'set', '--', '--literal']);
    expect(escaped.subargs).toEqual(['set', '--literal']);
  });

  test('rejects unknown flags, missing flag values, and invalid --max-states', () => {
    expect(() => parseCliArgs(['--unknown'])).toThrow(/Unknown flag/);
    expect(() => parseCliArgs(['run', '--model'])).toThrow(/Missing value/);
    expect(() => parseCliArgs(['machines', 'graph', 'agent', '--max-states', '0'])).toThrow(
      /positive integer/,
    );
    expect(() => parseCliArgs(['--json=true'])).toThrow(/does not accept a value/);
  });
});
