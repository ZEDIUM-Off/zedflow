import { describe, expect, test } from 'vite-plus/test';
import {
  formatFlatHuman,
  formatInspectHuman,
  formatTraceHuman,
  formatTreeHuman,
  formatUsage,
} from './runs-format.ts';
import type { RunTreeNode } from './runs-reader.ts';

const usage = { inputTokens: 2, outputTokens: 3, totalTokens: 5, costUsd: 0.125 };
const node = (runId: string, children: readonly RunTreeNode[] = []): RunTreeNode => ({
  run: {
    runId,
    machineId: 'flow',
    childActorId: runId,
    status: 'done',
    checkpointCount: 2,
    createdAt: '',
    updatedAt: '',
  },
  usage: { selfUsage: usage, childrenUsage: usage, totalUsage: usage },
  children,
});

describe('runs formatters', () => {
  test('renders nested connectors and total usage without flattening', () => {
    const output = formatTreeHuman([node('root', [node('first', [node('leaf')]), node('last')])]);
    expect(output).toContain('└─ root');
    expect(output).toContain('   ├─ first');
    expect(output).toContain('   │  └─ leaf');
    expect(output).toContain('   └─ last');
    expect(output).toContain('childActorId=leaf');
    expect(output).toContain('checkpoints=2');
    expect(output).toContain('totalUsage: input=2 output=3 tokens=5 USD=0.125');
  });

  test('renders flat entries and empty lists and traces', () => {
    expect(formatFlatHuman([node('flat').run])).not.toContain('└─');
    expect(formatFlatHuman([])).toBe('No runs found.');
    expect(formatTreeHuman([])).toBe('No runs found.');
    expect(formatTraceHuman([])).toBe('No trace events recorded.');
    expect(formatTraceHuman([{ seq: 1 }])).toBe('{"seq":1}');
    expect(formatUsage(usage)).toBe('input=2 output=3 tokens=5 USD=0.125');
  });

  test('includes steps, effects, all usage categories and recursive children on inspect', () => {
    const output = formatInspectHuman({
      runId: 'root',
      machineId: 'flow',
      status: 'done',
      state: 'done',
      steps: 4,
      effects: [
        {
          effectKey: 'fx',
          status: 'failed',
          replayPolicy: 'safe',
          attempts: 2,
          interruptionReason: 'restart_limit',
        },
      ],
      selfUsage: usage,
      childrenUsage: usage,
      totalUsage: usage,
      children: [node('child', [node('leaf')])],
    });
    expect(output).toContain('steps: 4');
    expect(output).toContain('reason=restart_limit');
    for (const label of ['selfUsage', 'childrenUsage', 'totalUsage']) {
      expect(output).toContain(`${label}: input=2 output=3 tokens=5 USD=0.125`);
    }
    expect(output).toContain('     └─ leaf');
  });
});
