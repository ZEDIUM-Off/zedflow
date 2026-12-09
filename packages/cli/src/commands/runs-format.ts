import type { RunIndexEntry, RunUsageSummary } from '@zf/durable';
import type { EffectSummary, RunInspectPayload, RunTreeNode } from './runs-reader.ts';

export const formatUsage = (usage: RunUsageSummary): string =>
  `input=${String(usage.inputTokens)} output=${String(usage.outputTokens)} tokens=${String(usage.totalTokens)} USD=${String(usage.costUsd)}`;

const formatRun = (run: RunIndexEntry): string =>
  `${run.runId}  ${run.machineId}  [${run.status}]  checkpoints=${String(run.checkpointCount)}${run.childActorId === undefined ? '' : `  childActorId=${run.childActorId}`}  updated=${run.updatedAt}`;

export const formatFlatHuman = (runs: readonly RunIndexEntry[]): string =>
  runs.length === 0 ? 'No runs found.' : runs.map(formatRun).join('\n');

const treeLines = (nodes: readonly RunTreeNode[], prefix: string): readonly string[] =>
  nodes.flatMap((node, index) => {
    const last = index === nodes.length - 1;
    return [
      `${prefix}${last ? '└─' : '├─'} ${formatRun(node.run)}  totalUsage: ${formatUsage(node.usage.totalUsage)}`,
      ...treeLines(node.children, `${prefix}${last ? '   ' : '│  '}`),
    ];
  });

export const formatTreeHuman = (nodes: readonly RunTreeNode[]): string =>
  nodes.length === 0 ? 'No runs found.' : treeLines(nodes, '').join('\n');

const formatEffect = (effect: EffectSummary): string =>
  `  - ${effect.effectKey} [${effect.status}] policy=${effect.replayPolicy} attempts=${String(effect.attempts)}${effect.interruptionReason === undefined ? '' : ` reason=${effect.interruptionReason}`}`;

export const formatInspectHuman = (payload: RunInspectPayload): string =>
  [
    `runId: ${payload.runId}`,
    `machine: ${payload.machineId}`,
    `status: ${payload.status}`,
    `state: ${JSON.stringify(payload.state)}`,
    `steps: ${String(payload.steps)}`,
    `effects: ${String(payload.effects.length)}`,
    ...payload.effects.map(formatEffect),
    `selfUsage: ${formatUsage(payload.selfUsage)}`,
    `childrenUsage: ${formatUsage(payload.childrenUsage)}`,
    `totalUsage: ${formatUsage(payload.totalUsage)}`,
    `children: ${String(payload.children.length)}`,
    ...treeLines(payload.children, '  '),
  ].join('\n');

export const formatTraceHuman = (events: readonly unknown[]): string =>
  events.length === 0
    ? 'No trace events recorded.'
    : events.map((event) => JSON.stringify(event)).join('\n');
