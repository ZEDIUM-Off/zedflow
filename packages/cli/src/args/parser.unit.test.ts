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

  test('parses --request-id and --restart-limit flags in both spaced and inline forms', () => {
    const spaced = parseCliArgs([
      'run',
      'agent',
      '--request-id',
      'req-123',
      '--restart-limit',
      '3',
    ]);
    expect(spaced.flags).toMatchObject({ requestId: 'req-123', restartLimit: 3 });

    const inline = parseCliArgs(['run', 'agent', '--request-id=req-456', '--restart-limit=7']);
    expect(inline.flags).toMatchObject({ requestId: 'req-456', restartLimit: 7 });
  });

  test('parses --machine, --profile, --status, --oauth, --flat, and --limit flags', () => {
    const parsed = parseCliArgs([
      'auth',
      'login',
      'openai',
      '--machine',
      'reviewer',
      '--profile=work',
      '--status',
      'waiting',
      '--oauth',
      '--flat',
      '--limit',
      '25',
    ]);
    expect(parsed.flags).toMatchObject({
      machine: 'reviewer',
      profile: 'work',
      status: 'waiting',
      oauth: true,
      flat: true,
      limit: 25,
    });

    for (const flag of ['--local', '-l', '--template', '--kind']) {
      expect(() => parseCliArgs(['run', flag])).toThrow(/Unknown flag/);
    }
  });

  test('rejects unknown flags, missing flag values, and invalid integer flags', () => {
    expect(() => parseCliArgs(['--unknown'])).toThrow(/Unknown flag/);
    expect(() => parseCliArgs(['run', '--model'])).toThrow(/Missing value/);
    expect(() => parseCliArgs(['run', '--request-id'])).toThrow(/Missing value/);
    expect(() => parseCliArgs(['machines', 'graph', 'agent', '--max-states', '0'])).toThrow(
      /positive integer/,
    );
    expect(() => parseCliArgs(['run', 'agent', '--restart-limit', '0'])).toThrow(
      /positive integer/,
    );
    expect(() => parseCliArgs(['run', 'agent', '--restart-limit', '-2'])).toThrow(
      /positive integer/,
    );
    expect(() => parseCliArgs(['run', 'agent', '--restart-limit', '1.5'])).toThrow(
      /positive integer/,
    );
    expect(() => parseCliArgs(['run', 'agent', '--restart-limit', 'abc'])).toThrow(
      /positive integer/,
    );
    expect(() => parseCliArgs(['runs', 'list', '--limit', '0'])).toThrow(/positive integer/);
    expect(() => parseCliArgs(['auth', 'login', 'openai', '--oauth=true'])).toThrow(
      /does not accept a value/,
    );
    expect(() => parseCliArgs(['--json=true'])).toThrow(/does not accept a value/);
  });
});

test('keeps remote targets and explicit local grants separate', () => {
  expect(
    parseCliArgs(['--connect', '/runtime/s', '--root=p', 'tui', '--attach', 'run-1']).flags,
  ).toMatchObject({ connect: '/runtime/s', root: 'p', attach: 'run-1' });
  expect(() => parseCliArgs(['--project=p', 'runs', 'list'])).toThrow(/Unknown flag/);
  expect(
    parseCliArgs(['serve', '.', '--allow-control', '--allow-start', '--socket', '/runtime/s'])
      .flags,
  ).toMatchObject({ allowControl: true, allowStart: true, socket: '/runtime/s' });
  expect(parseCliArgs(['run', 'demo', '--zcp']).flags.zcp).toBe(true);
  expect(parseCliArgs(['docs', 'domains/clients/hosting.md', '--open']).flags.open).toBe(true);
  expect(() => parseCliArgs(['docs', '--open=true'])).toThrow(/does not accept a value/);
});
