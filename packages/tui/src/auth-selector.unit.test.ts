import { stripTerminalSequences } from '@earendil-works/pi-tui';
import { beforeAll, describe, expect, test, vi } from 'vite-plus/test';
import { AuthSelectorPanel } from './auth-selector.ts';
import { initTheme } from './pi-components.ts';
import type { TuiAuthProvider } from './types.ts';

beforeAll(() => initTheme('dark'));

const plain = (lines: readonly string[]): string =>
  lines.map((line) => stripTerminalSequences(line)).join('\n');

const providers: readonly TuiAuthProvider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic (Claude Pro/Max)',
    isSubscription: true,
    status: { kind: 'configured', type: 'oauth', source: 'OAuth' },
  },
  {
    id: 'openai',
    name: 'OpenAI (ChatGPT subscription)',
    loginLabel: 'Sign in with ChatGPT',
    isSubscription: true,
  },
];

describe('AuthSelectorPanel', () => {
  test('renders Pi OAuthSelectorComponent, filters by initialQuery, and selects provider', () => {
    const selected: TuiAuthProvider[] = [];
    const panel = new AuthSelectorPanel({
      providers,
      initialQuery: 'chatgpt',
      onSelect: (provider) => selected.push(provider),
      onCancel: vi.fn(),
    });

    const rendered = plain(panel.render(100));
    expect(rendered).toContain('OpenAI (ChatGPT subscription)');
    expect(rendered).not.toContain('Anthropic (Claude Pro/Max)');

    panel.handleInput('\r');
    expect(selected.map((provider) => provider.id)).toEqual(['openai']);
    panel.dispose();
  });

  test('strips terminal control sequences from provider names and status sources, and cancels on Escape', () => {
    const onCancel = vi.fn();
    const panel = new AuthSelectorPanel({
      providers: [
        {
          id: 'evil',
          name: 'Evil\u001b]52;c;ZXZpbA==\u0007 Provider\u202e',
          status: { kind: 'configured', type: 'oauth', source: 'OAuth\u001b[2J' },
        },
      ],
      initialQuery: '',
      onSelect: vi.fn(),
      onCancel,
    });

    const raw = panel.render(100).join('\n');
    expect(raw).not.toContain('\u001b]52;');
    expect(raw).not.toContain('\u202e');
    expect(raw).not.toContain('\u001b[2J');
    expect(plain(panel.render(100))).toContain('Evil Provider');

    panel.handleInput('\u001b');
    expect(onCancel).toHaveBeenCalledTimes(1);
    panel.dispose();
  });
});
