import { getSelectListTheme } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth, type Component } from '@earendil-works/pi-tui';
import type { RunView } from '@zf/client';
import { inline, thinking } from './presentation.ts';
const tokens = (n: unknown, prefix: string): string => {
  if (typeof n !== 'number' || !Number.isFinite(n) || !n) {
    return '';
  }
  if (prefix === '$') {
    return `$${n.toFixed(3)}`;
  }
  return prefix + (n < 1000 ? String(n) : `${(n / 1000).toFixed(1)}k`);
};

export const totals = (usage: unknown): string => {
  if (!usage || typeof usage !== 'object') {
    return '';
  }
  const values = usage as Record<string, unknown>;
  return [
    tokens(values['inputTokens'], '↑'),
    tokens(values['outputTokens'], '↓'),
    tokens(values['costUsd'], '$'),
  ]
    .filter(Boolean)
    .join(' ');
};

/** Session-free equivalent of Pi's two-line footer. Only report measurements the run supplies. */
export const footer = (view: RunView, location?: string): Component => {
  const count = view.data['turnCount'];
  const turns = typeof count === 'number' ? `${count} ${count === 1 ? 'turn' : 'turns'}` : '';
  const left = [totals(view.data['usage']), turns, view.interactive ? '' : 'read only']
    .filter(Boolean)
    .join(' ');
  const right = `${inline(view.data['model'])} • ${thinking(view)}`;
  const dim = getSelectListTheme().description;
  return {
    invalidate: () => {},
    render: (width) => {
      const head = truncateToWidth(inline(location ?? view.projectId), width);
      const stats = truncateToWidth(left, Math.max(0, width - visibleWidth(right) - 1));
      const model = truncateToWidth(right, width);
      const gap = Math.max(0, width - visibleWidth(stats) - visibleWidth(model));
      return [dim(head), dim(`${stats}${' '.repeat(gap)}${model}`)];
    },
  };
};
