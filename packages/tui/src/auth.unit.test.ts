import { beforeAll, describe, expect, test, vi } from 'vite-plus/test';
import { loginOAuth } from './auth.ts';
import type { TuiContext } from './context.ts';
import { initTheme } from './pi-components.ts';
import type { TuiAuthCapability, TuiAuthInteraction, TuiAuthProvider, TuiPanel } from './types.ts';

beforeAll(() => initTheme('dark'));

const createContext = (auth?: TuiAuthCapability) => {
  let closed = false;
  const messages: string[] = [];
  const screen: {
    readonly tui: { readonly requestRender: ReturnType<typeof vi.fn> };
    dialog: TuiPanel | undefined;
    readonly focus: (next?: TuiPanel) => void;
    readonly message: (text: string) => void;
  } = {
    tui: { requestRender: vi.fn() },
    dialog: undefined,
    focus: (next?: TuiPanel): void => {
      if (screen.dialog && screen.dialog !== next) {
        screen.dialog.dispose?.();
      }
      screen.dialog = next;
    },
    message: (text: string): void => {
      messages.push(text);
    },
  };
  const context = {
    screen,
    closed: () => closed,
    ...(auth ? { auth } : {}),
  } as unknown as TuiContext;
  return {
    context,
    messages,
    getDialog: () => screen.dialog,
    close: () => {
      closed = true;
      screen.dialog?.dispose?.();
      screen.dialog = undefined;
    },
  };
};

const openai: TuiAuthProvider = {
  id: 'openai',
  name: 'OpenAI (ChatGPT subscription)',
  loginLabel: 'Sign in with ChatGPT',
  signedInLabel: 'Signed in with ChatGPT',
};

describe('loginOAuth', () => {
  test('refuses locally when auth capability is absent', async () => {
    const { context } = createContext();
    await expect(loginOAuth(context, 'openai')).rejects.toThrow(
      'OAuth login is only available in a local zf tui session.',
    );
  });

  test('runs direct provider login, masks errors without leaking secrets, and handles empty lists', async () => {
    const auth: TuiAuthCapability = {
      listProviders: vi.fn().mockResolvedValueOnce([openai]).mockResolvedValueOnce([]),
      login: vi.fn().mockRejectedValueOnce(new Error('raw token sk-secret-leak-123')),
    };
    const harness = createContext(auth);

    await loginOAuth(harness.context, 'openai');
    expect(harness.messages[0]).toContain('OAuth login failed.');
    expect(harness.messages[0]).not.toContain('sk-secret-leak-123');
    expect(harness.getDialog()).toBeUndefined();

    await loginOAuth(harness.context, '');
    expect(harness.messages[1]).toBe('No OAuth login providers available.');
  });

  test('aborts provider loading when loading dialog is cancelled or replaced', async () => {
    let seenSignal: AbortSignal | undefined;
    let resolveList!: (providers: readonly TuiAuthProvider[]) => void;
    const login = vi.fn<TuiAuthCapability['login']>();
    const auth: TuiAuthCapability = {
      listProviders: (signal?: AbortSignal) => {
        seenSignal = signal;
        return new Promise<readonly TuiAuthProvider[]>((resolve) => {
          resolveList = resolve;
        });
      },
      login,
    };
    const harness = createContext(auth);
    const pending = loginOAuth(harness.context, 'openai');

    harness.getDialog()?.handleInput?.('\u001b');
    expect(seenSignal?.aborted).toBe(true);

    resolveList([openai]);
    await pending;
    expect(login).not.toHaveBeenCalled();
    expect(harness.messages).toEqual(['Login cancelled']);
  });

  test('ignores late login completion after dialog is replaced or closed', async () => {
    let seenSignal: AbortSignal | undefined;
    let resolveLogin!: () => void;
    const auth: TuiAuthCapability = {
      listProviders: async () => [openai],
      login: (_id: string, interaction: TuiAuthInteraction) => {
        seenSignal = interaction.signal;
        return new Promise<void>((resolve) => {
          resolveLogin = resolve;
        });
      },
    };
    const harness = createContext(auth);
    const pending = loginOAuth(harness.context, 'openai');
    await vi.waitFor(() => expect(seenSignal).toBeDefined());

    harness.close();
    expect(seenSignal?.aborted).toBe(true);

    resolveLogin();
    await pending;
    expect(harness.messages).toEqual([]);
  });
});
