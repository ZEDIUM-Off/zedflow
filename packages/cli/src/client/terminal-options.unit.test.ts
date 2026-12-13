import type { TuiAuthCapability } from '@zf/tui';
import { describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { terminalOptions } from './terminal-options.ts';

const fakeAuth: TuiAuthCapability = {
  listProviders: async () => [],
  login: async () => undefined,
};

describe('terminalOptions', () => {
  test('attaches local auth capability only for local TUI and local --attach sessions', () => {
    const signal = new AbortController().signal;

    const local = terminalOptions(parseCliArgs(['tui']).flags, '/tmp/demo', signal, fakeAuth);
    expect(local.auth).toBe(fakeAuth);

    const localAttach = terminalOptions(
      parseCliArgs(['tui', '--attach', 'run-1']).flags,
      '/tmp/demo',
      signal,
      fakeAuth,
    );
    expect(localAttach.auth).toBe(fakeAuth);
  });

  test('omits local auth capability whenever --connect or --project targets a remote host', () => {
    const signal = new AbortController().signal;

    const withConnect = terminalOptions(
      parseCliArgs(['tui', '--connect', 'https://host.example/zcp']).flags,
      '/tmp/demo',
      signal,
      fakeAuth,
    );
    expect(withConnect.auth).toBeUndefined();

    const withProject = terminalOptions(
      parseCliArgs(['tui', '--project', 'remote-proj']).flags,
      '/tmp/demo',
      signal,
      fakeAuth,
    );
    expect(withProject.auth).toBeUndefined();
  });
});
