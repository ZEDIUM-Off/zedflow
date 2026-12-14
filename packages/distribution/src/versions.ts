import { z } from 'zod';

// Release policy restricts prereleases to ordered stages with a numeric counter.
const number = '(0|[1-9]\\d{0,8})';
const core = `${number}\\.${number}\\.${number}`;
const pattern = new RegExp(`^${core}(?:-(dev|alpha|beta|rc)\\.${number})?$`);
export const version = z.string().regex(pattern, 'Expected x.y.z or x.y.z-<dev|alpha|beta|rc>.n');
export const channel = z.enum(['release', 'preview', 'dev']);
export type Channel = z.infer<typeof channel>;

export const channelOf = (value: string): Channel => {
  version.parse(value);
  if (value.includes('-dev.')) {
    return 'dev';
  }
  return value.includes('-') ? 'preview' : 'release';
};

const components = (value: string): number[] => {
  const [, major, minor, patch, stage, count] = pattern.exec(version.parse(value)) ?? [];
  return [
    Number(major),
    Number(minor),
    Number(patch),
    ['dev', 'alpha', 'beta', 'rc', 'release'].indexOf(stage ?? 'release'),
    Number(count ?? 0),
  ];
};

export const compare = (left: string, right: string): number => {
  const other = components(right);
  return (
    components(left)
      .map((part, i) => part - (other[i] ?? 0))
      .find(Boolean) ?? 0
  );
};

export const select = (values: string[], target: string): string => {
  const candidates = values.filter((v) => v === target || channelOf(v) === target);
  const chosen = candidates.sort(compare).at(-1);
  if (!chosen) {
    throw new Error(`No matching distribution: ${target}`);
  }
  return chosen;
};
