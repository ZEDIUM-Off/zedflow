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
  test('prints usage and exits 0 when invoked with no arguments', async () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const command = new Command({ stdout: stdout.writer, stderr: stderr.writer });
    const code = await command.run([]);
    expect(code).toBe(0);
    expect(stdout.chunks.join('')).toContain('Usage: zf');
    expect(stderr.chunks).toEqual([]);
  });

  test('reports unknown commands on stderr and exits 1', async () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const command = new Command({ stdout: stdout.writer, stderr: stderr.writer });
    const code = await command.run(['unknown']);
    expect(code).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks.join('')).toContain('Unknown command: unknown');
  });
});
