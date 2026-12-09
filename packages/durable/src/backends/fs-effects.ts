import { appendFile, readFile, truncate } from 'node:fs/promises';
import type { EffectJournalState } from './contract.ts';
import { hasErrorCode } from './fs-files.ts';
import { foldEffectJournalLines } from '../durable/effect-journal-codec.ts';

const isJson = (raw: string): boolean => {
  try {
    JSON.parse(raw);
    return true;
  } catch {
    return false;
  }
};

// The caller owns the run's session lease while recovering a torn append.
const repairJournalTail = async (file: string, raw: string): Promise<void> => {
  if (raw.length === 0 || raw.endsWith('\n')) {
    return;
  }
  const tailOffset = raw.lastIndexOf('\n') + 1;
  if (isJson(raw.slice(tailOffset)) || raw.slice(tailOffset).trim().length === 0) {
    await appendFile(file, '\n', 'utf8');
  } else {
    await truncate(file, Buffer.byteLength(raw.slice(0, tailOffset)));
  }
};

export const loadFsEffects = async (file: string): Promise<EffectJournalState | undefined> => {
  try {
    const raw = await readFile(file, 'utf8');
    return foldEffectJournalLines(raw, file);
  } catch (error) {
    if (hasErrorCode(error, 'ENOENT')) {
      return undefined;
    }
    throw error;
  }
};

// Only the session-lock owner may repair the journal before appending new events.
export const repairFsEffects = async (file: string): Promise<void> => {
  try {
    const raw = await readFile(file, 'utf8');
    foldEffectJournalLines(raw, file);
    await repairJournalTail(file, raw);
  } catch (error) {
    if (!hasErrorCode(error, 'ENOENT')) {
      throw error;
    }
  }
};
