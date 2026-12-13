import { stripTerminalSequences, type TUI } from '@earendil-works/pi-tui';
import { beforeAll, describe, expect, test, vi } from 'vite-plus/test';
import { AuthLoginDialog } from './auth-dialog.ts';
import { initTheme } from './pi-components.ts';
import type { TuiAuthProvider } from './types.ts';

beforeAll(() => initTheme('dark'));

const fakeTui = (): { readonly tui: TUI; readonly requestRender: ReturnType<typeof vi.fn> } => {
  const requestRender = vi.fn();
  return { tui: { requestRender } as unknown as TUI, requestRender };
};

const plain = (lines: readonly string[]): string =>
  lines.map((line) => stripTerminalSequences(line)).join('\n');

const openaiProvider: TuiAuthProvider = {
  id: 'openai',
  name: 'OpenAI (ChatGPT subscription)',
  loginLabel: 'Sign in with ChatGPT',
  isSubscription: true,
};

describe('AuthLoginDialog', () => {
  test('keeps auth_url visible alongside masked manual_code prompt and clears only prompt on prompt.signal abort', async () => {
    const { tui } = fakeTui();
    const onCancel = vi.fn();
    const dialog = new AuthLoginDialog(tui, openaiProvider, onCancel);

    dialog.notify({
      type: 'auth_url',
      url: 'https://auth.example.test/authorize?client=chatgpt',
      instructions: 'A browser window should open.',
    });

    const promptAbort = new AbortController();
    const pending = dialog.prompt({
      type: 'manual_code',
      message: 'Paste the authorization code (or full redirect URL):',
      placeholder: 'http://localhost:1455/auth/callback?code=...',
      signal: promptAbort.signal,
    });

    const withPrompt = plain(dialog.render(100));
    expect(withPrompt).toContain('Sign in with ChatGPT');
    expect(withPrompt).toContain('https://auth.example.test/authorize?client=chatgpt');
    expect(withPrompt).toContain('Paste the authorization code');

    promptAbort.abort();
    await expect(pending).rejects.toThrow('Login cancelled');
    expect(dialog.signal.aborted).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();

    const afterPromptAbort = plain(dialog.render(100));
    expect(afterPromptAbort).toContain('https://auth.example.test/authorize?client=chatgpt');
    expect(afterPromptAbort).not.toContain('Paste the authorization code');
    dialog.dispose();
  });

  test('renders device_code, info, and progress events with terminal sequence sanitization', () => {
    const { tui } = fakeTui();
    const dialog = new AuthLoginDialog(tui, openaiProvider, vi.fn());

    dialog.notify({
      type: 'device_code',
      userCode: 'ABCD-1234\u001b]52;c;ZXZpbA==\u0007',
      verificationUri: 'https://auth.example.test/device',
    });
    dialog.notify({
      type: 'info',
      message: 'Approve on your device\u202e',
      links: [{ label: 'Docs\u001b[31m', url: 'https://auth.example.test/docs' }],
    });
    dialog.notify({ type: 'progress', message: 'Polling token endpoint...\u001b[2J' });

    const raw = dialog.render(100).join('\n');
    expect(raw).not.toContain('\u001b]52;');
    expect(raw).not.toContain('\u202e');
    expect(raw).not.toContain('\u001b[2J');

    const text = plain(dialog.render(100));
    expect(text).toContain('ABCD-1234');
    expect(text).toContain('https://auth.example.test/device');
    expect(text).toContain('Approve on your device');
    expect(text).toContain('Polling token endpoint...');
    dialog.dispose();
  });

  test('cancels on Escape, aborts signal, rejects pending prompt, and ignores late updates', async () => {
    const { tui } = fakeTui();
    const onCancel = vi.fn();
    const dialog = new AuthLoginDialog(tui, openaiProvider, onCancel);
    const pending = dialog.prompt({ type: 'secret', message: 'Paste token' });

    dialog.handleInput('secret-value');
    dialog.handleInput('\u001b');

    await expect(pending).rejects.toThrow('Login cancelled');
    expect(dialog.signal.aborted).toBe(true);
    expect(onCancel).toHaveBeenCalledTimes(1);

    dialog.notify({ type: 'progress', message: 'Late progress should not appear' });
    await expect(dialog.prompt({ type: 'text', message: 'Late prompt' })).rejects.toThrow(
      'Login cancelled',
    );
    expect(plain(dialog.render(100))).not.toContain('Late progress');
    expect(plain(dialog.render(100))).not.toContain('secret-value');
  });
});
