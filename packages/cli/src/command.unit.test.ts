import { describe, expect, test } from 'vite-plus/test';
import { Command } from './command.ts';

const createBuffer = () => {
  const chunks: string[] = [];
  return {
    chunks,
    writer: {
      write: (chunk: string): void => {
        chunks.push(chunk);
      },
    },
  };
};

describe('Command', () => {
  test('prints usage and exits 0 when invoked with no arguments or --help', async () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const command = new Command({ stdout: stdout.writer, stderr: stderr.writer });
    expect(await command.run([])).toBe(0);
    expect(stdout.chunks.join('')).toContain('Usage: zf');
    expect(stderr.chunks).toEqual([]);

    const helpOut = createBuffer();
    const helpCmd = new Command({ stdout: helpOut.writer, stderr: stderr.writer });
    expect(await helpCmd.run(['--help'])).toBe(0);
    expect(helpOut.chunks.join('')).toContain('Commands:');
  });

  test('reports unknown commands and parse errors on stderr and exits 1', async () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const command = new Command({ stdout: stdout.writer, stderr: stderr.writer });
    expect(await command.run(['unknown'])).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks.join('')).toContain('Unknown command: unknown');

    const jsonErr = createBuffer();
    const jsonCmd = new Command({ stdout: stdout.writer, stderr: jsonErr.writer });
    expect(await jsonCmd.run(['--bad-flag', '--json'])).toBe(1);
    expect(JSON.parse(jsonErr.chunks.join(''))).toMatchObject({ ok: false });
  });
  test('rejects removed commands and advertises the installed documentation', async () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const command = new Command({ stdout: stdout.writer, stderr: stderr.writer });
    for (const removed of ['packages', 'tools', 'projects']) {
      expect(await command.run([removed])).toBe(1);
    }
    expect(await command.run(['--help'])).toBe(0);
    expect(stdout.chunks.join('')).toContain(
      '<run|runs|config|auth|models|machines|docs|roots|serve|tui>',
    );
    expect(stdout.chunks.join('')).not.toContain('scaffold');
  });
});
