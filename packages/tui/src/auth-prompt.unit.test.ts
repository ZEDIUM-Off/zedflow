import { stripTerminalSequences } from '@earendil-works/pi-tui';
import { beforeAll, describe, expect, test, vi } from 'vite-plus/test';
import { AuthPromptWidget, cleanAuthLine, cleanAuthText } from './auth-prompt.ts';
import { initTheme } from './pi-components.ts';

beforeAll(() => initTheme('dark'));

const plain = (lines: readonly string[]): string =>
  lines.map((line) => stripTerminalSequences(line)).join('\n');

describe('AuthPromptWidget', () => {
  test('masks manual_code and secret input, supports edit/clear, and never echoes submitted secret', () => {
    const submitted: string[] = [];
    const widget = new AuthPromptWidget(
      {
        type: 'manual_code',
        message: 'Paste callback URL',
        placeholder: 'http://localhost:1455/auth/callback?code=...',
      },
      (value) => submitted.push(value),
      vi.fn(),
    );

    widget.handleInput('http://localhost:1455/auth/callback?code=secret-token-99');
    const rendered = plain(widget.render(100));
    expect(rendered).toContain('Paste callback URL');
    expect(rendered).toContain('Input is masked');
    expect(rendered).toContain('•'.repeat(10));
    expect(rendered).not.toContain('secret-token-99');

    widget.handleInput('\u007f');
    widget.handleInput('8');
    widget.handleInput('\r');
    expect(submitted).toEqual(['http://localhost:1455/auth/callback?code=secret-token-98']);
    expect(plain(widget.render(100))).not.toContain('•');
    expect(plain(widget.render(100))).not.toContain('secret-token');

    widget.handleInput('discard-me');
    widget.handleInput('\u0015');
    widget.handleInput('\r');
    expect(submitted).toEqual(['http://localhost:1455/auth/callback?code=secret-token-98', '']);
  });

  test('renders unmasked text prompts and clears buffer on dispose or cancel', () => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const widget = new AuthPromptWidget(
      { type: 'text', message: 'Tenant domain', placeholder: 'example.com' },
      onSubmit,
      onCancel,
    );

    widget.handleInput('acme.example');
    expect(plain(widget.render(80))).toContain('> acme.example');
    widget.dispose();
    expect(plain(widget.render(80))).not.toContain('acme.example');

    widget.handleInput('ephemeral');
    widget.handleInput('\u001b');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(plain(widget.render(80))).not.toContain('ephemeral');
  });

  test('navigates and submits select prompts with sanitized option text', () => {
    const submitted: string[] = [];
    const widget = new AuthPromptWidget(
      {
        type: 'select',
        message: 'Choose workspace\u001b]52;c;ZXZpbA==\u0007',
        options: [
          { id: 'personal', label: 'Personal\u001b[31m', description: 'Private\u202e' },
          { id: 'team', label: 'Team Workspace', description: 'Shared' },
        ],
      },
      (value) => submitted.push(value),
      vi.fn(),
    );

    const raw = widget.render(90).join('\n');
    expect(raw).not.toContain('\u001b]52;');
    expect(raw).not.toContain('\u202e');
    expect(plain(widget.render(90))).toContain('Choose workspace');
    expect(plain(widget.render(90))).toContain('Personal');

    widget.handleInput('\u001b[B');
    widget.handleInput('\r');
    expect(submitted).toEqual(['team']);
  });

  test('strips terminal control sequences and bidi overrides in cleanAuth helpers', () => {
    expect(cleanAuthLine('OpenAI\u001b]52;c;abc\u0007\nChatGPT\u202e')).toBe('OpenAI ChatGPT');
    const cleaned = cleanAuthText('Line 1\u001b[2J\nLine 2\u009b31m');
    expect(cleaned).not.toContain('\u001b');
    expect(cleaned).not.toContain('\u009b');
    expect(cleaned).toContain('Line 1\nLine 2');
  });

  test('accepts Kitty CSI-u and modifyOtherKeys printable characters while ignoring non-printable escapes', () => {
    const submitted: string[] = [];
    const widget = new AuthPromptWidget(
      { type: 'manual_code', message: 'Paste callback URL' },
      (value) => submitted.push(value),
      vi.fn(),
    );

    const sequence = [
      '\u001b[27;2;69~', // modifyOtherKeys Shift+E -> 'E'
      '\u001b[59:58;2u', // Kitty CSI-u shifted ':'
      '\u001b[47:63;2u', // Kitty CSI-u shifted '?'
      '\u001b[27;2;61~', // modifyOtherKeys '='
      '\u001b[27;2;38~', // modifyOtherKeys '&'
      '\u001b[97u', // Kitty CSI-u 'a'
      '\u001b[120;5u', // Kitty CSI-u Ctrl+X (ignored)
      '\u001b[A', // Up arrow (ignored)
      '\u001b]52;c;ZXZpbA==\u0007', // OSC 52 (ignored)
    ];
    for (const key of sequence) {
      widget.handleInput(key);
    }
    const rendered = plain(widget.render(80));
    expect(rendered).toContain('••••••');
    expect(rendered).not.toContain('E:?=&a');

    widget.handleInput('\r');
    expect(submitted).toEqual(['E:?=&a']);
  });
});
