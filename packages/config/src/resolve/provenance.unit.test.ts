import { describe, expect, test } from 'vite-plus/test';
import { ProvenanceTracker } from './provenance.ts';

describe('ProvenanceTracker', () => {
  test('tracks leaf key origins and overwrites with higher precedence layers', () => {
    const tracker = new ProvenanceTracker();
    tracker.record(
      { model: { provider: 'openai', id: 'gpt-5' }, thinking: 'low' },
      { level: 'global', scope: 'global', source: '~/.zedflow/zedflow.config.ts' },
    );
    tracker.record(
      { model: { id: 'gpt-5-mini' } },
      { level: 'project', scope: 'project', source: 'zedflow.config.ts' },
    );
    expect(tracker.get('model.provider')?.level).toBe('global');
    expect(tracker.get('model.id')?.level).toBe('project');
    expect(tracker.get('thinking')?.scope).toBe('global');
    expect(Object.keys(tracker.snapshot()).sort()).toEqual([
      'model.id',
      'model.provider',
      'thinking',
    ]);
  });
});
