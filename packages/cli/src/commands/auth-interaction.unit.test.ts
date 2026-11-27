import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { AuthFileStorage } from '@zf/ai';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { CliPresenter } from '../output/presenter.ts';
import { createTargetedCredentialStore, TerminalAuthInteraction } from './auth-interaction.ts';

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
});
