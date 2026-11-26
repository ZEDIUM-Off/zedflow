import type { ModelType } from '@earendil-works/pi-ai';

export interface CustomModelCost {
  readonly input: number;
  readonly output: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
}

export type ReportIssue = (path: string, message: string) => void;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const isNonEmpty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export const isPositive = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;

const isNonNeg = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

export const parseModelType = (
  raw: unknown,
  path: string,
  report: ReportIssue,
): ModelType | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === 'chat' || raw === 'image' || raw === 'classifier') {
    return raw;
  }
  report(path, 'Expected "chat", "image", or "classifier"');
  return undefined;
};

export const parseHeaderMap = (
  raw: unknown,
  path: string,
  report: ReportIssue,
): Record<string, string> | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  if (!isRecord(raw)) {
    report(path, 'Expected headers object');
    return undefined;
  }
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === 'string') {
      headers[k] = v;
    } else {
      report(`${path}.${k}`, 'Expected string header value');
    }
  }
  return headers;
};

export const parseModalityList = (
  raw: unknown,
  path: string,
  report: ReportIssue,
): readonly ('text' | 'image')[] | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  if (!Array.isArray(raw)) {
    report(path, 'Expected array of modalities');
    return undefined;
  }
  const out: ('text' | 'image')[] = [];
  raw.forEach((item: unknown) => {
    if (item === 'text' || item === 'image') {
      out.push(item);
    } else {
      report(path, 'Expected modality "text" or "image"');
    }
  });
  return out;
};

export const parseCostEntry = (
  raw: unknown,
  path: string,
  report: ReportIssue,
): CustomModelCost | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  if (
    !isRecord(raw) ||
    !isNonNeg(raw['input']) ||
    !isNonNeg(raw['output']) ||
    !isNonNeg(raw['cacheRead']) ||
    !isNonNeg(raw['cacheWrite'])
  ) {
    report(path, 'Expected cost with non-negative input/output/cacheRead/cacheWrite');
    return undefined;
  }
  return {
    input: raw['input'],
    output: raw['output'],
    cacheRead: raw['cacheRead'],
    cacheWrite: raw['cacheWrite'],
  };
};
