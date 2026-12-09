import { readdir, unlink } from 'node:fs/promises';
import { isRunUsageSummary } from '../backends/contract.ts';
import { isValidRunId } from '../backends/layout.ts';
import type { RunIndexEntry, RunIndexFilter } from './run-index.ts';

const validStatuses = new Set<unknown>(['running', 'waiting', 'done', 'error', 'stopped']);

const isOptionalString = (value: unknown): boolean =>
  value === undefined || typeof value === 'string';

const hasValidCore = (value: Record<string, unknown>, runId: string): boolean =>
  value['runId'] === runId &&
  typeof value['machineId'] === 'string' &&
  validStatuses.has(value['status']) &&
  typeof value['createdAt'] === 'string' &&
  typeof value['updatedAt'] === 'string';

const hasValidMeta = (value: Record<string, unknown>): boolean => {
  const parent = value['parentRunId'];
  const count = value['checkpointCount'];
  return (
    isOptionalString(value['machineVersion']) &&
    isOptionalString(value['childActorId']) &&
    (parent === undefined || (typeof parent === 'string' && isValidRunId(parent))) &&
    typeof count === 'number' &&
    Number.isSafeInteger(count) &&
    count >= 0
  );
};

export const parseRunMeta = (value: unknown, runId: string): RunIndexEntry => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Invalid run metadata for "${runId}"`);
  }
  const record = value as Record<string, unknown>;
  const usage = record['selfUsage'];
  if (
    !hasValidCore(record, runId) ||
    !hasValidMeta(record) ||
    (usage !== undefined && !isRunUsageSummary(usage))
  ) {
    throw new Error(`Invalid run metadata for "${runId}"`);
  }
  return value as RunIndexEntry;
};

export const matchesRunFilter = (entry: RunIndexEntry, filter: RunIndexFilter): boolean =>
  (filter.machineId === undefined || entry.machineId === filter.machineId) &&
  (filter.parentRunId === undefined || entry.parentRunId === filter.parentRunId) &&
  (filter.status === undefined || entry.status === filter.status);

export const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

export const listRunDirectories = async (runsDir: string): Promise<readonly string[]> => {
  try {
    const entries = await readdir(runsDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() && isValidRunId(entry.name))
      .map((entry) => entry.name);
  } catch (error) {
    if (isNotFoundError(error)) {
      return [];
    }
    throw error;
  }
};

export const removeRunMeta = async (file: string): Promise<boolean> => {
  try {
    await unlink(file);
    return true;
  } catch (error) {
    if (isNotFoundError(error)) {
      return false;
    }
    throw error;
  }
};
