import { describe, expect, test } from 'vite-plus/test';
import { CliPresenter } from './presenter.ts';

const createBuffer = () => {
  const chunks: string[] = [];
  return {
    chunks,
    text: () => chunks.join(''),
    writer: {
      write: (chunk: string): void => {
        chunks.push(chunk);
      },
    },
  };
};

describe('CliPresenter', () => {
  test('redacts sensitive fields in JSON output', () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const presenter = new CliPresenter({
      stdout: stdout.writer,
      stderr: stderr.writer,
      json: true,
    });

    presenter.data({ apiKey: 'sk-super-secret', nested: { token: 'tok-123' }, ok: true });

    const parsed = JSON.parse(stdout.text()) as {
      apiKey: string;
      nested: { token: string };
      ok: boolean;
    };
    expect(parsed).toEqual({
      apiKey: '[REDACTED]',
      nested: { token: '[REDACTED]' },
      ok: true,
    });
    expect(stdout.text()).not.toContain('sk-super-secret');
    expect(stderr.text()).toBe('');
  });

  test('formats human output and structured errors cleanly', () => {
    const stdout = createBuffer();
    const stderr = createBuffer();
    const human = new CliPresenter({ stdout: stdout.writer, stderr: stderr.writer, json: false });
    human.data({ ok: true }, 'All good');
    human.error('Bad input');

    expect(stdout.text()).toBe('All good\n');
    expect(stderr.text()).toBe('Error: Bad input\n');

    const jsonErr = createBuffer();
    const jsonPresenter = new CliPresenter({ stderr: jsonErr.writer, json: true });
    jsonPresenter.error('Failed', { secret: 'hidden' });
    expect(JSON.parse(jsonErr.text())).toEqual({
      ok: false,
      error: 'Failed',
      details: { secret: '[REDACTED]' },
    });
  });
});
