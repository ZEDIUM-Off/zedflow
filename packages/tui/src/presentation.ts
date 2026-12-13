import { getMarkdownTheme, getSelectListTheme, initTheme, rawKeyHint } from './pi-components.ts';

import type { RunView } from '@zf/client';
import { safeText } from './safe-text.ts';

export const isAgent = (view: RunView): boolean =>
  view.contract?.id === 'agent' && view.contract.version === 1;

export const inTurn = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && Object.hasOwn(value, 'turn');

export const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const;
export const thinking = (view: RunView): (typeof levels)[number] =>
  levels.find((s) => view.data['thinking'] === s) ?? 'off';

export const inline = (value: unknown): string =>
  typeof value === 'string' ? safeText(value).replaceAll('\n', ' ') : '';

let ready = false;
export const prepareTheme = (): void => {
  if (!ready) {
    const background = Number(process.env['COLORFGBG']?.split(';').at(-1));
    initTheme(background >= 7 && background !== 8 ? 'light' : 'dark');
    ready = true;
  }
};

const captions = [
  ['escape', 'interrupt'],
  ['ctrl+c/ctrl+d', 'clear/exit'],
  ['/', 'commands'],
  ['ctrl+o', 'more'],
  ['ctrl+l', 'select model'],
  ['ctrl+p', 'cycle models'],
  ['shift+tab', 'cycle thinking level'],
  ['enter', 'send or steer'],
  ['alt+enter', 'queue follow-up'],
  ['alt+up', 'edit queued follow-ups'],
  ['shift+enter', 'new line'],
  ['pgup/pgdn', 'scroll'],
  ['/login', 'sign in with OAuth'],
  ['/inspect', 'inspect the run'],
] as const;

export const startup = (expanded: boolean): string => {
  const hints = captions.map(([key, description]) => rawKeyHint(key, description));
  const keys = expanded ? hints.join('\n') : hints.slice(0, 4).join(' · ');
  const { selectedText, description } = getSelectListTheme();
  const title = getMarkdownTheme().bold(selectedText('Zedflow'));
  const hint = expanded ? '' : `\n${description('Press ctrl+o to show full startup help.')}`;
  return `${title} ${description('agent')}\n${keys}${hint}\n\n${description('Use /login to sign in, /model to select a model, or /help to explore Zedflow commands.')}`;
};
