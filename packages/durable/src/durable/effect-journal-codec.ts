import type { EffectJournalEvent, EffectJournalState } from '../backends/contract.ts';

const validEntryStatuses = new Set<unknown>(['in_flight', 'committed', 'failed']);
const validEntryPolicies = new Set<unknown>(['safe', 'unsafe']);

const isValidJournalEvent = (value: unknown): value is EffectJournalEvent => {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  if (rec['kind'] === 'step') {
    return typeof rec['key'] === 'string' && rec['key'].length > 0;
  }
  const entry = rec['entry'] as Record<string, unknown> | undefined;
  if (rec['kind'] !== 'entry' || typeof entry !== 'object' || entry === null) {
    return false;
  }
  return [
    typeof entry['key'] === 'string',
    Boolean(entry['key']),
    validEntryStatuses.has(entry['status']),
    validEntryPolicies.has(entry['recordedPolicy']),
    Number.isSafeInteger(entry['attempts']),
    Number(entry['attempts']) >= 0,
    typeof entry['partialOutput'] === 'string',
    typeof entry['updatedAt'] === 'string',
  ].every(Boolean);
};

const parseJournalLine = (
  line: string,
  isLast: boolean,
  lineNo: number,
  source: string,
): EffectJournalEvent | undefined => {
  try {
    const parsed: unknown = JSON.parse(line);
    if (isValidJournalEvent(parsed)) {
      return parsed;
    }
  } catch {
    if (isLast) {
      return undefined;
    }
  }
  throw new Error(`Invalid effect journal event at line ${String(lineNo)} in "${source}"`);
};

export const serializeEffectEvent = (event: EffectJournalEvent): string =>
  `${JSON.stringify(event)}\n`;

const foldEvent = (state: EffectJournalState, event: EffectJournalEvent): void => {
  if (event.kind === 'entry') {
    Object.defineProperty(state.entries, event.entry.key, {
      value: event.entry,
      enumerable: true,
      configurable: true,
    });
  } else if (!Object.hasOwn(state.steps, event.key)) {
    Object.defineProperty(state.steps, event.key, { value: event.value, enumerable: true });
  }
};

export const foldEffectJournalLines = (
  raw: string,
  source = 'effects.jsonl',
): EffectJournalState => {
  const state: EffectJournalState = { version: 1, entries: {}, steps: {} };
  const lines = raw.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (line.trim().length === 0) {
      continue;
    }
    const event = parseJournalLine(line, i === lines.length - 1, i + 1, source);
    if (event !== undefined) {
      foldEvent(state, event);
    }
  }
  return state;
};
