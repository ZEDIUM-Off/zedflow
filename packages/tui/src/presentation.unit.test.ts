import { describe, expect, test } from 'vite-plus/test';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { agentView } from '../tests/support/fake-client.ts';
import { RichText, styledLine } from './rich-text.ts';
import { footer, totals } from './footer.ts';
import { prepareTheme } from './presentation.ts';
import { Executions } from './executions.ts';

prepareTheme();
const esc = String.fromCharCode(27);
const hostile = `${esc}]52;c;secret\u0007${esc}[2J\u009b31m\u202e`;
const text = (component: RichText) => component.render(64).join('\n');

describe('Pi presentation boundary', () => {
  test('keeps SGR but not cursor, clipboard or hyperlink instructions', () => {
    const line = styledLine(`${hostile}${esc}[1mhello${esc}[0m${esc}]8;;file:///etc\u0007`);
    expect(line).toContain(`${esc}[1mhello${esc}[0m`);
    expect(line).not.toContain(`${esc}]`);
    expect(line).not.toContain(`${esc}[2J`);
    expect(line).not.toContain('\u009b');
    expect(line).not.toContain('\u202e');
  });

  test.each(['user', 'assistant'] as const)(
    'styles %s Markdown without entity-based escapes',
    (format) => {
      const message = new RichText();
      message.update({ format, text: `**Bold** ${hostile} &#27;]52;c;x&#7; [link](file:///a)` });
      const output = text(message);
      expect(output).toContain('Bold');
      expect(output).not.toContain('**Bold**');
      expect(output).toContain(`${esc}[`);
      expect(output).not.toContain(`${esc}]`);
      expect(output).not.toContain(`${esc}[2J`);
    },
  );

  test('reuses the streamed component, highlights fenced TypeScript and replaces the final text', () => {
    const message = new RichText();
    message.update({ format: 'assistant', text: '```ts\nconst ', streaming: true });
    message.update({
      format: 'assistant',
      text: 'value = 42;\n```',
      append: true,
      streaming: true,
    });
    const result = text(message);
    expect(stripTerminalSequences(result)).toContain('const value = 42;');
    expect(result.split(esc).length).toBeGreaterThan(5);
    message.update({ format: 'assistant', text: 'Complete' });
    expect(text(message)).not.toContain('value');
    expect(text(message)).toContain('Complete');
  });

  test.each([1, 8, 24, 64, 130])('fits both footer lines into %i cells', (width) => {
    const view = agentView();
    const component = footer(
      { ...view, data: { ...view.data, model: `fake/🧑‍💻${hostile}` } },
      `repo (main) ${hostile}`,
    );
    const lines = component.render(width);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      expect(line).not.toContain(`${esc}]`);
    }
  });

  test('does not imply a token budget, subscription or price that the host did not report', () => {
    expect(totals({ inputTokens: 1234, outputTokens: 24, costUsd: 0.1234 })).toBe(
      '↑1.2k ↓24 $0.123',
    );
    expect(totals({ inputTokens: 0, costUsd: '123', other: 'secret' })).toBe('');
    expect(totals(undefined)).toBe('');
  });
});

describe('CodeCall cards', () => {
  test('joins phases to the outcome, ignores identical snapshots and separates repeats', () => {
    const executions = new Executions();
    const progress = { type: 'code.progress', entry: 'scripts/001-test.ts' };
    const first = executions.progress({ ...progress, phase: 'checking' });
    expect(executions.progress({ ...progress, phase: 'running' }).key).toBe(first.key);
    const view = {
      ...agentView(),
      data: { lastExecution: { ordinal: 1, ok: false, durationMs: 20 } },
    };
    expect(executions.snapshot(view)).toMatchObject([
      { key: first.key, execution: { ok: false, durationMs: 20 } },
    ]);
    expect(executions.snapshot(view)).toEqual([]);
    expect(executions.progress(progress).key).not.toBe(first.key);
  });

  test('interrupts a pending card before reattachment and never guesses a previous entry', () => {
    const executions = new Executions();
    const previous = executions.progress({ type: 'code.progress', entry: 'script' });
    executions.interrupt();
    const view = {
      ...agentView(),
      data: { lastExecution: { ordinal: 5, ok: true, durationMs: 135 } },
    };
    const [card] = executions.snapshot(view);
    expect(card?.text).toBe('#5');
    expect(card?.key).not.toBe(previous.key);
  });
});
