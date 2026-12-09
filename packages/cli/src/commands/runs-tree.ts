import { aggregateRunTreeUsage, type RunIndexEntry } from '@zf/durable';
import type { RunTreeNode } from './runs-reader.ts';

export const buildRunNode = (
  run: RunIndexEntry,
  entries: readonly RunIndexEntry[],
  allEntries: readonly RunIndexEntry[] = entries,
): RunTreeNode => {
  const usage = aggregateRunTreeUsage(allEntries, run.runId);
  const children = entries
    .filter((entry) => entry.parentRunId === run.runId)
    .map((entry) => buildRunNode(entry, entries, allEntries));
  return { run, usage, children };
};

export const buildRunForest = (
  entries: readonly RunIndexEntry[],
  allEntries: readonly RunIndexEntry[] = entries,
): readonly RunTreeNode[] => {
  const ids = new Set(entries.map((entry) => entry.runId));
  const roots = entries.filter(
    (entry) => entry.parentRunId === undefined || !ids.has(entry.parentRunId),
  );
  return roots.map((entry) => buildRunNode(entry, entries, allEntries));
};
