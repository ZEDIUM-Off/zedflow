import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigValidationError } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { createTraceTools } from './trace-tools.ts';

const tempDirs: string[] = [];

const makeTraceFile = async (lines: readonly string[]): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-trace-tools-'));
  tempDirs.push(dir);
  const filePath = join(dir, 'trace.jsonl');
  await writeFile(filePath, `${lines.join('\n')}\n`, 'utf8');
  return filePath;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('createTraceTools', () => {
  test('creates read-only trace_summary and trace_read Zod tools', async () => {
    const filePath = await makeTraceFile([
      JSON.stringify({ type: 'turn.start', actorId: 'root', turn: 1 }),
      'corrupt-line',
      JSON.stringify({ type: 'tool.call', actorId: 'root', tool: 'read' }),
      JSON.stringify({ type: 'turn.end', actorId: 'child', turn: 1 }),
    ]);
    const [summaryTool, readTool] = createTraceTools(filePath);
    expect(summaryTool.name).toBe('trace_summary');
    expect(summaryTool.readOnly).toBe(true);
    expect(summaryTool.replay).toBe('safe');
    expect(readTool.name).toBe('trace_read');
    expect(readTool.readOnly).toBe(true);
    expect(readTool.replay).toBe('safe');

    const summary = await summaryTool.execute('call-sum-1', {});
    expect(summary.details).toEqual({
      filePath,
      total: 3,
      matched: 3,
      malformed: 1,
      byType: { 'turn.start': 1, 'tool.call': 1, 'turn.end': 1 },
    });

    const filtered = await readTool.execute('call-read-1', {
      actorId: 'root',
      offset: 0,
      limit: 1,
    });
    expect(filtered.details.entries).toHaveLength(1);
    expect(filtered.details.entries[0]?.type).toBe('turn.start');
    expect(filtered.details.hasMore).toBe(true);

    const tailed = await readTool.execute('call-tail-1', { tail: true, limit: 2 });
    expect(tailed.details.entries.map((entry) => entry.type)).toEqual(['tool.call', 'turn.end']);
  });

  test('rejects invalid trace tool arguments with ConfigValidationError', async () => {
    const filePath = await makeTraceFile([]);
    const [summaryTool, readTool] = createTraceTools(filePath);
    await expect(summaryTool.execute('call-bad-1', { extra: true })).rejects.toThrowError(
      ConfigValidationError,
    );
    await expect(readTool.execute('call-bad-2', { limit: 0 })).rejects.toThrowError(
      ConfigValidationError,
    );
  });
});
