import { describe, expect, test } from 'vite-plus/test';
import {
  parseActorManifest,
  readActorReplayPolicy,
  tagActorReplayPolicy,
  ZEDFLOW_REPLAY_POLICY,
} from './actor-schema.ts';
import { ConfigValidationError } from './errors.ts';

describe('actor-schema', () => {
  test('parses valid actor.zf.json manifests with unsafe replay default', () => {
    const manifest = parseActorManifest({
      id: 'slackNotify',
      description: 'Send notification to Slack',
      entry: './slack.ts',
    });
    expect(manifest).toEqual({
      id: 'slackNotify',
      description: 'Send notification to Slack',
      entry: './slack.ts',
      replay: 'unsafe',
      tags: [],
    });
    const safe = parseActorManifest({
      id: 'fetchDocs',
      description: 'Fetch documentation',
      entry: './fetch.ts',
      replay: 'safe',
      tags: ['http'],
    });
    expect(safe.replay).toBe('safe');
    expect(safe.tags).toEqual(['http']);
  });

  test('rejects invalid actor ids and unknown properties', () => {
    expect(() =>
      parseActorManifest({ id: '1bad', description: 'Invalid', entry: './bad.ts' }),
    ).toThrow(ConfigValidationError);
    expect(() =>
      parseActorManifest({ id: 'ok', description: 'Desc', entry: './ok.ts', extra: true }),
    ).toThrow(ConfigValidationError);
  });

  test('tags and reads declarative replay policy on actor logic and actor refs', () => {
    const logic = tagActorReplayPolicy({ id: 'modelCall' }, 'safe');
    expect(ZEDFLOW_REPLAY_POLICY).toBe(Symbol.for('zedflow.replayPolicy'));
    expect(readActorReplayPolicy(logic)).toBe('safe');
    expect(readActorReplayPolicy({ logic })).toBe('safe');
    expect(readActorReplayPolicy({ logic: { id: 'untagged' } })).toBeUndefined();
    expect(readActorReplayPolicy(null)).toBeUndefined();
  });
});
