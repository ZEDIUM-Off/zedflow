import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { AuthFileStorage, type AuthEvent, type AuthInteraction, type AuthPrompt } from '@zf/ai';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { CliPresenter } from '../output/presenter.ts';
import {
  createTargetedCredentialStore,
  getOrCreateDeviceId,
  TerminalAuthInteraction,
  toPlainAuthInteraction,
} from './auth-interaction.ts';

const dirs: string[] = [];

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('TerminalAuthInteraction', () => {
  test('renders auth events through presenter text output', () => {
    const out: string[] = [];
    const presenter = new CliPresenter({ stdout: { write: (chunk) => out.push(chunk) } });
    const interaction = new TerminalAuthInteraction(presenter);

    interaction.notify({
      type: 'auth_url',
      url: 'https://auth.example.com/start',
      instructions: 'Complete login in browser',
    });
    interaction.notify({
      type: 'device_code',
      userCode: 'ABCD-1234',
      verificationUri: 'https://auth.example.com/device',
    });
    interaction.notify({
      type: 'info',
      message: 'Docs available',
      links: [{ label: 'Help', url: 'https://auth.example.com/help' }],
    });
    interaction.notify({ type: 'progress', message: 'Waiting for confirmation...' });

    const rendered = out.join('');
    expect(rendered).toContain('https://auth.example.com/start');
    expect(rendered).toContain('Complete login in browser');
    expect(rendered).toContain('ABCD-1234');
    expect(rendered).toContain('Help: https://auth.example.com/help');
    expect(rendered).toContain('Waiting for confirmation...');
  });

  test('reads manual code and select answers from streams', async () => {
    const out: string[] = [];
    const presenter = new CliPresenter({ stdout: { write: (chunk) => out.push(chunk) } });
    const input = new PassThrough();
    const output = new PassThrough();
    const interaction = new TerminalAuthInteraction(presenter, { input, output });

    const codePromise = interaction.prompt({
      type: 'manual_code',
      message: 'Paste code',
      placeholder: 'code',
    });
    input.write('  auth-code-99  \n');
    await expect(codePromise).resolves.toBe('auth-code-99');

    const input2 = new PassThrough();
    const interaction2 = new TerminalAuthInteraction(presenter, { input: input2, output });
    const selectPromise = interaction2.prompt({
      type: 'select',
      message: 'Choose tenant',
      options: [
        { id: 'personal', label: 'Personal' },
        { id: 'corp', label: 'Corporate', description: 'Work account' },
      ],
    });
    input2.write('2\n');
    await expect(selectPromise).resolves.toBe('corp');
  });

  test('preserves notify and prompt as own enumerable properties when spread', async () => {
    const out: string[] = [];
    const presenter = new CliPresenter({ stdout: { write: (chunk) => out.push(chunk) } });
    const input = new PassThrough();
    const output = new PassThrough();
    const interaction: AuthInteraction = new TerminalAuthInteraction(presenter, { input, output });
    const spread = { ...interaction, signal: new AbortController().signal };

    expect(typeof spread.notify).toBe('function');
    expect(typeof spread.prompt).toBe('function');

    spread.notify({ type: 'progress', message: 'Spread ok' });
    const answerPromise = spread.prompt({ type: 'manual_code', message: 'Paste code' });
    input.write('spread-code\n');

    await expect(answerPromise).resolves.toBe('spread-code');
    expect(out.join('')).toContain('Spread ok');
  });

  test('aborts pending prompt when prompt signal fires', async () => {
    const presenter = new CliPresenter({ stdout: { write: () => undefined } });
    const input = new PassThrough();
    const output = new PassThrough();
    const interaction = new TerminalAuthInteraction(presenter, { input, output });
    const controller = new AbortController();

    const pending = interaction.prompt({
      type: 'manual_code',
      message: 'Paste callback URL',
      signal: controller.signal,
    });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('toPlainAuthInteraction', () => {
  test('copies prototype methods onto own enumerable properties', async () => {
    const seen: string[] = [];
    class PrototypeInteraction implements AuthInteraction {
      public readonly signal = new AbortController().signal;
      public notify(event: AuthEvent): void {
        seen.push(event.type);
      }
      public async prompt(prompt: AuthPrompt): Promise<string> {
        return `reply:${prompt.type}`;
      }
    }

    const plain = toPlainAuthInteraction(new PrototypeInteraction());
    const spread = { ...plain };

    spread.notify({ type: 'progress', message: 'hi' });
    expect(seen).toEqual(['progress']);
    await expect(spread.prompt({ type: 'text', message: 'q' })).resolves.toBe('reply:text');
    expect(spread.signal).toBeDefined();
  });
});

describe('getOrCreateDeviceId', () => {
  test('creates a persistent 0o600 UUID file and reuses it across calls', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zf-device-id-'));
    dirs.push(root);
    const globalDir = join(root, 'global');

    const first = getOrCreateDeviceId(globalDir);
    const second = getOrCreateDeviceId(globalDir);

    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(second).toBe(first);
    expect((await stat(join(globalDir, 'device-id'))).mode & 0o777).toBe(0o600);
  });
});

describe('createTargetedCredentialStore', () => {
  test('maps provider credential operations to a composite target key in AuthFileStorage', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zf-auth-target-'));
    dirs.push(root);
    const storage = new AuthFileStorage(join(root, 'auth.zf.json'));
    const targeted = createTargetedCredentialStore(storage, 'anthropic@work');

    await targeted.modify('anthropic', async () => ({
      type: 'oauth',
      access: 'acc-1',
      refresh: 'ref-1',
      expires: 123456,
    }));

    expect(await storage.get('anthropic@work')).toMatchObject({
      type: 'oauth',
      access: 'acc-1',
    });
    expect(await targeted.read('anthropic')).toMatchObject({ type: 'oauth', access: 'acc-1' });
    expect(await targeted.list()).toEqual([{ providerId: 'anthropic@work', type: 'oauth' }]);

    await targeted.delete('anthropic');
    expect(await storage.get('anthropic@work')).toBeUndefined();
  });

  test('blocks reads and late writes when AbortSignal is already aborted or aborts during modify', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zf-auth-abort-'));
    dirs.push(root);
    const storage = new AuthFileStorage(join(root, 'auth.zf.json'));
    const targeted = createTargetedCredentialStore(storage, 'openai');

    const preAborted = new AbortController();
    preAborted.abort(new Error('cancelled before lock'));
    await expect(targeted.read('openai', { signal: preAborted.signal })).rejects.toThrow();
    await expect(
      targeted.modify(
        'openai',
        async () => ({ type: 'oauth', access: 'late', refresh: 'late', expires: 1 }),
        { signal: preAborted.signal },
      ),
    ).rejects.toThrow();
    expect(await storage.get('openai')).toBeUndefined();

    const midAbort = new AbortController();
    await expect(
      targeted.modify(
        'openai',
        async () => {
          midAbort.abort(new Error('cancelled during exchange'));
          return { type: 'oauth', access: 'late-2', refresh: 'late-2', expires: 2 };
        },
        { signal: midAbort.signal },
      ),
    ).rejects.toThrow();
    expect(await storage.get('openai')).toBeUndefined();
  });
});
