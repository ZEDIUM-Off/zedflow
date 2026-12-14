import { expect, test } from 'vite-plus/test';
import { CliPresenter } from '../output/presenter.ts';
import { distributionCommand } from './version-command.ts';

test('provides short, detailed and machine-readable versions without a project', async () => {
  const output: string[] = [];
  const stdout = {
    write: (s: string): void => {
      output.push(s);
    },
  };
  const show = async (...args: string[]) =>
    distributionCommand(args, new CliPresenter({ stdout, json: args.includes('--json') }));
  await show('--version');
  expect(output.pop()).toMatch(/^Zedflow \d+\.\d+\.\d+/);
  await show('version', '--packages');
  expect(output.pop()).toContain('@zf/tui:');
  await show('version', '--json');
  expect(JSON.parse(output.pop() ?? '')).toMatchObject({
    channel: 'dev',
    protocols: { zcp: '0.2.0' },
  });
  await expect(show('version', '--other')).rejects.toThrow('Usage');
});
