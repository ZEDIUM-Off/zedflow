import { describe, expect, test } from 'vite-plus/test';
import {
  readActorReplayPolicy,
  tagActorReplayPolicy,
  toolNameSchema,
  toolReplayPolicySchema,
  ZEDFLOW_REPLAY_POLICY,
} from './replay-policy.ts';

describe('replay-policy', () => {
  test('validates tool names starting with an ASCII letter', () => {
    expect(toolNameSchema.parse('readFile')).toBe('readFile');
    expect(toolNameSchema.parse('git_status-1')).toBe('git_status-1');
    expect(() => toolNameSchema.parse('')).toThrow();
    expect(() => toolNameSchema.parse('123bad')).toThrow();
    expect(() => toolNameSchema.parse('bad.name')).toThrow();
  });

  test('validates safe and unsafe replay policies', () => {
    expect(toolReplayPolicySchema.parse('safe')).toBe('safe');
    expect(toolReplayPolicySchema.parse('unsafe')).toBe('unsafe');
    expect(() => toolReplayPolicySchema.parse('always')).toThrow();
  });

  test('tags and reads declarative replay policy on actor logic and actor refs', () => {
    const logic = tagActorReplayPolicy({ id: 'modelCall' }, 'safe');
    expect(ZEDFLOW_REPLAY_POLICY).toBe(Symbol.for('zedflow.replayPolicy'));
    expect(readActorReplayPolicy(logic)).toBe('safe');
    expect(readActorReplayPolicy({ logic })).toBe('safe');
    expect(readActorReplayPolicy(tagActorReplayPolicy({ id: 'shell' }, 'unsafe'))).toBe('unsafe');
    expect(readActorReplayPolicy({ logic: { id: 'untagged' } })).toBeUndefined();
    expect(readActorReplayPolicy(null)).toBeUndefined();
    expect(readActorReplayPolicy('not-an-object')).toBeUndefined();
  });
});
