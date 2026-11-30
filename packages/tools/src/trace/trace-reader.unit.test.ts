import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { TraceReader } from './trace-reader.ts';

const tempDirs: string[] = [];

const makeTraceFile = async (lines: readonly string[]): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'zf-trace-reader-'));
  tempDirs.push(dir);
  const filePath = join(dir, 'trace.jsonl');
  await writeFile(filePath, `${lines.join('\n')}\n`, 'utf8');
  return filePath;
};

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('TraceReader', () => {
  test('reads bounded pages while skipping blank lines and reporting malformed lines', async () => {
    const filePath = await makeTraceFile([
      JSON.stringify({ type: 'turn.start', actorId: 'agent-1', step: 1 }),
      '   ',
      '{not-json',
      JSON.stringify({ type: 'tool.call', actorId: 'agent-1', step: 2 }),
      '["not-an-object"]',
      JSON.stringify({ type: 'turn.end', actorId: 'agent-2', step: 3 }),
    ]);
    const reader = new TraceReader(filePath);
    const page1 = await reader.readPage({ offset: 0, limit: 2 });
    expect(page1.entries.map((entry) => entry.lineNumber)).toEqual([1, 4]);
    expect(page1.totalMatched).toBe(3);
    expect(page1.hasMore).toBe(true);
    expect(page1.malformed).toHaveLength(2);
    expect(page1.malformed[0]?.lineNumber).toBe(3);
    expect(page1.malformed[1]?.lineNumber).toBe(5);

    const page2 = await reader.readPage({ offset: 2, limit: 2 });
    expect(page2.entries.map((entry) => entry.type)).toEqual(['turn.end']);
    expect(page2.hasMore).toBe(false);
  });

  test('filters entries by type and actorId across readPage and count', async () => {
    const filePath = await makeTraceFile([
      JSON.stringify({ type: 'tool.call', actorId: 'a1', tool: 'read' }),
      JSON.stringify({ type: 'tool.call', actorId: 'a2', tool: 'grep' }),
      JSON.stringify({ type: 'turn.end', actorId: 'a1' }),
      JSON.stringify({ type: 'tool.call', actorId: 'a1', tool: 'write' }),
    ]);
    const reader = new TraceReader(filePath);
    const page = await reader.readPage({ type: 'tool.call', actorId: 'a1', limit: 10 });
    expect(page.entries).toHaveLength(2);
    expect(page.entries[0]?.data['tool']).toBe('read');
    expect(page.entries[1]?.data['tool']).toBe('write');

    const counts = await reader.count({ actorId: 'a1' });
    expect(counts).toEqual({
      total: 4,
      matched: 3,
      malformed: 0,
      byType: { 'tool.call': 2, 'turn.end': 1 },
    });
  });

  test('reads and filters canonical JsonlTraceSink records using actorAddress', async () => {
    const filePath = await makeTraceFile([
      JSON.stringify({ type: '@xstate.actor', actorAddress: 'wf', runId: 'r1' }),
      JSON.stringify({ type: '@xstate.transition', actorAddress: 'wf/tool:0', runId: 'r1' }),
      JSON.stringify({ type: '@xstate.deadLetter', actorAddress: 'wf/missing', runId: 'r1' }),
    ]);
    const reader = new TraceReader(filePath);
    const byAddress = await reader.readPage({ actorAddress: 'wf/tool:0' });
    expect(byAddress.entries).toHaveLength(1);
    expect(byAddress.entries[0]?.actorAddress).toBe('wf/tool:0');
    expect(byAddress.entries[0]?.type).toBe('@xstate.transition');

    const byLegacyAlias = await reader.count({ actorId: 'wf/missing' });
    expect(byLegacyAlias.matched).toBe(1);
    expect(byLegacyAlias.byType).toEqual({ '@xstate.deadLetter': 1 });
  });

  test('tails the last N matching entries with bounded memory', async () => {
    const lines = Array.from({ length: 10 }, (_, idx) =>
      JSON.stringify({ type: 'event', actorId: 'agent', seq: idx + 1 }),
    );
    const filePath = await makeTraceFile(lines);
    const reader = new TraceReader(filePath);
    const result = await reader.tail(3);
    expect(result.entries.map((entry) => entry.data['seq'])).toEqual([8, 9, 10]);
    expect(result.offset).toBe(7);
    expect(result.totalMatched).toBe(10);
    expect(result.hasMore).toBe(false);
  });

  test('returns empty results when trace file does not exist', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'zf-trace-missing-'));
    tempDirs.push(dir);
    const reader = new TraceReader(join(dir, 'missing.jsonl'));
    expect(await reader.count()).toEqual({ total: 0, matched: 0, malformed: 0, byType: {} });
    expect(await reader.readPage({ limit: 5 })).toEqual({
      entries: [],
      malformed: [],
      offset: 0,
      limit: 5,
      totalMatched: 0,
      hasMore: false,
    });
  });
});
