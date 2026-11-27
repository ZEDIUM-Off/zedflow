import { join, resolve } from 'node:path';
import { describe, expect, test } from 'vite-plus/test';
import { RunLayout, assertValidRunId, isValidRunId } from './layout.ts';

describe('RunLayout', () => {
  test('computes deterministic paths under runsDir', () => {
    const root = resolve('/tmp/zf-runs-test');
    const layout = new RunLayout(root);

    expect(layout.runsDir).toBe(root);
    expect(layout.runDir('run-01_a.b')).toBe(join(root, 'run-01_a.b'));
    expect(layout.checkpointFile('run-01')).toBe(join(root, 'run-01', 'checkpoint.json'));
    expect(layout.effectsFile('run-01')).toBe(join(root, 'run-01', 'effects.json'));
    expect(layout.traceFile('run-01')).toBe(join(root, 'run-01', 'trace.jsonl'));
    expect(layout.metaFile('run-01')).toBe(join(root, 'run-01', 'meta.json'));
    expect(layout.indexFile()).toBe(join(root, 'index.json'));
    expect(layout.requestsFile()).toBe(join(root, 'requests.json'));
  });

  test('validates runId format and rejects traversal attempts', () => {
    expect(isValidRunId('abc123')).toBe(true);
    expect(isValidRunId('Run_1.2-3')).toBe(true);
    expect(assertValidRunId('valid-run')).toBe('valid-run');

    for (const invalid of ['', '.', '..', '../escape', 'a/b', 'a\\b', '-leading', '.hidden']) {
      expect(isValidRunId(invalid)).toBe(false);
      expect(() => assertValidRunId(invalid)).toThrow(/Invalid runId/);
    }
  });

  test('rejects invalid runId across all path builders', () => {
    const layout = new RunLayout('/tmp/zf-runs-test');
    expect(() => layout.runDir('../bad')).toThrow(/Invalid runId/);
    expect(() => layout.checkpointFile('a/b')).toThrow(/Invalid runId/);
    expect(() => layout.effectsFile('a/b')).toThrow(/Invalid runId/);
    expect(() => layout.traceFile('.dot')).toThrow(/Invalid runId/);
    expect(() => layout.metaFile('..')).toThrow(/Invalid runId/);
  });
});
