import { getKeybindings, stripTerminalSequences, type TUI } from '@earendil-works/pi-tui';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vite-plus/test';
import { AuthLoginDialog } from './auth-dialog.ts';
import { initTheme } from './pi-components.ts';
import type { TuiAuthProvider } from './types.ts';

beforeAll(() => initTheme('dark'));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const fakeTui = (): { readonly tui: TUI; readonly requestRender: ReturnType<typeof vi.fn> } => {
  const requestRender = vi.fn();
  return { tui: { requestRender } as unknown as TUI, requestRender };
};

const plain = (lines: readonly string[]): string =>
  lines.map((line) => stripTerminalSequences(line)).join('\n');

const stubHeadlessOsc52 = (): readonly string[] => {
  vi.stubEnv('DISPLAY', '');
  vi.stubEnv('WAYLAND_DISPLAY', '');
  vi.stubEnv('TERMUX_VERSION', '');
  vi.stubEnv('WT_SESSION', '');
  vi.stubEnv('SSH_CONNECTION', 'fixture');
  const osc52: string[] = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk, encoding, callback) => {
    const text = typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8');
    if (text.includes('\u001b]52;')) {
      osc52.push(text);
      return true;
    }
    if (typeof encoding === 'function') {
      return originalWrite(chunk, encoding);
    }
    return originalWrite(chunk, encoding, callback);
  });
  return osc52;
};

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
      url: 'oauth-fixture://auth.example.test/authorize?client=chatgpt',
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
    expect(withPrompt).toContain('oauth-fixture://auth.example.test/authorize?client=chatgpt');
    expect(withPrompt).toContain('ctrl+x to copy');
    expect(withPrompt).toContain('Paste the authorization code');

    promptAbort.abort();
    await expect(pending).rejects.toThrow('Login cancelled');
    expect(dialog.signal.aborted).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();

    const afterPromptAbort = plain(dialog.render(100));
    expect(afterPromptAbort).toContain(
      'oauth-fixture://auth.example.test/authorize?client=chatgpt',
    );
    expect(afterPromptAbort).not.toContain('Paste the authorization code');
    dialog.dispose();
  });

  test('delegates Ctrl+X to copy only the sign-in URL with manual prompt active and restores global keybindings', async () => {
    const osc52 = stubHeadlessOsc52();
    const beforeBindings = getKeybindings();
    const { tui } = fakeTui();
    const dialog = new AuthLoginDialog(tui, openaiProvider, vi.fn());
    expect(getKeybindings()).toBe(beforeBindings);

    const longUrl =
      'oauth-fixture://auth.example.test/api/accounts/authorize?client_id=dynamic&scope=chatgpt.tokens.use.direct&state=fixture-state-1234567890&code_challenge=challenge-abcdef0123456789';
    dialog.notify({
      type: 'auth_url',
      url: longUrl,
      instructions: 'Complete sign-in in your browser.\u001b]52;c;ZXZpbA==\u0007',
    });
    expect(getKeybindings()).toBe(beforeBindings);

    const pending = dialog.prompt({
      type: 'manual_code',
      message: 'Paste the final redirect URL:',
    });
    dialog.handleInput('callback-secret-token');
    dialog.handleInput('\u0018');
    expect(getKeybindings()).toBe(beforeBindings);

    await vi.waitFor(() => expect(osc52).toHaveLength(1));
    const expectedOsc52 = `\u001b]52;c;${Buffer.from(longUrl).toString('base64')}\u0007`;
    expect(osc52[0]).toBe(expectedOsc52);

    const narrowRaw = dialog.render(60).join('\n');
    expect(narrowRaw).not.toContain('\u001b]52;');
    const narrowText = plain(dialog.render(60));
    expect(narrowText).toContain('Copied URL to clipboard');
    expect(narrowText).not.toContain('callback-secret-token');

    dialog.handleInput('\r');
    await expect(pending).resolves.toBe('callback-secret-token');
    dialog.dispose();
  });

  test('renders device_code, info, and progress events with terminal sequence sanitization', () => {
    const { tui } = fakeTui();
    const dialog = new AuthLoginDialog(tui, openaiProvider, vi.fn());

    dialog.notify({
      type: 'device_code',
      userCode: 'ABCD-1234\u001b]52;c;ZXZpbA==\u0007',
      verificationUri: 'oauth-fixture://auth.example.test/device',
    });
    dialog.notify({
      type: 'info',
      message: 'Approve on your device\u202e',
      links: [{ label: 'Docs\u001b[31m', url: 'oauth-fixture://auth.example.test/docs' }],
    });
    dialog.notify({ type: 'progress', message: 'Polling token endpoint...\u001b[2J' });

    const raw = dialog.render(100).join('\n');
    expect(raw).not.toContain('\u001b]52;');
    expect(raw).not.toContain('\u202e');
    expect(raw).not.toContain('\u001b[2J');

    const text = plain(dialog.render(100));
    expect(text).toContain('ABCD-1234');
    expect(text).toContain('oauth-fixture://auth.example.test/device');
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
