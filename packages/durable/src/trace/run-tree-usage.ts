import type { RunTreeUsageSummary, RunUsageSummary } from '../backends/contract.ts';
import type { RunIndexEntry } from './run-index.ts';

const zeroUsage = (): RunUsageSummary => ({
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  costUsd: 0,
});

const addUsage = (left: RunUsageSummary, right: RunUsageSummary): RunUsageSummary => ({
  inputTokens: left.inputTokens + right.inputTokens,
  outputTokens: left.outputTokens + right.outputTokens,
  totalTokens: left.totalTokens + right.totalTokens,
  costUsd: left.costUsd + right.costUsd,
});

const groupChildren = (entries: readonly RunIndexEntry[]): Map<string, RunIndexEntry[]> => {
  const children = new Map<string, RunIndexEntry[]>();
  for (const entry of entries) {
    if (entry.parentRunId !== undefined) {
      const siblings = children.get(entry.parentRunId) ?? [];
      siblings.push(entry);
      children.set(entry.parentRunId, siblings);
    }
  }
  return children;
};

const sumDescendants = (runId: string, children: Map<string, RunIndexEntry[]>): RunUsageSummary => {
  const visited = new Set([runId]);
  const pending = [...(children.get(runId) ?? [])];
  let usage = zeroUsage();
  for (const child of pending) {
    if (visited.has(child.runId)) {
      throw new Error(`Cycle in run tree for "${runId}"`);
    }
    visited.add(child.runId);
    usage = addUsage(usage, child.selfUsage ?? zeroUsage());
    pending.push(...(children.get(child.runId) ?? []));
  }
  return usage;
};

export const aggregateRunTreeUsage = (
  entries: readonly RunIndexEntry[],
  runId: string,
): RunTreeUsageSummary => {
  const root = entries.find((entry) => entry.runId === runId);
  const selfUsage = root?.selfUsage ?? zeroUsage();
  const childrenUsage =
    root === undefined ? zeroUsage() : sumDescendants(runId, groupChildren(entries));
  return { selfUsage, childrenUsage, totalUsage: addUsage(selfUsage, childrenUsage) };
};
