import { applyListModifiers } from '@zf/config';
import { getPresetToolNames } from '../pi/builtin.ts';

const isModifier = (selector: string): boolean =>
  selector.startsWith('+') || selector.startsWith('-');

const expandToken = (token: string, availableNames: readonly string[]): readonly string[] => {
  if (token === 'all') {
    return availableNames;
  }
  if (token === 'coding' || token === 'readonly') {
    return getPresetToolNames(token);
  }
  return [token];
};

const expandModifier = (modifier: string, availableNames: readonly string[]): readonly string[] => {
  const sign = modifier.slice(0, 1);
  const target = modifier.slice(1);
  return expandToken(target, availableNames).map((name) => `${sign}${name}`);
};

export const selectToolsByPolicy = (
  availableNames: readonly string[],
  selectors: readonly string[],
): string[] => {
  if (selectors.length === 0) {
    return [];
  }
  const plain = selectors.filter((selector) => !isModifier(selector));
  const modifiers = selectors.filter(isModifier);
  const base =
    plain.length > 0
      ? plain.flatMap((token) => expandToken(token, availableNames))
      : [...availableNames];
  const expandedModifiers = modifiers.flatMap((modifier) =>
    expandModifier(modifier, availableNames),
  );
  const selected = applyListModifiers(base, expandedModifiers);
  const available = new Set(availableNames);
  return selected.filter((name) => available.has(name));
};
