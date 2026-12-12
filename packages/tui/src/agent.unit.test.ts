import { describe, expect, it } from 'vite-plus/test';
import { agentExtension } from './agent.ts';
import { agentView } from '../tests/support/fake-client.ts';

const busyView = () => ({ ...agentView(), state: { turn: 'callingModel' } });

const delta = (text: string) => ({ type: 'model.delta', text });

describe('agentExtension transient replies', () => {
  it('appends a continuous stream and reconciles its authoritative reply in place', () => {
    const renderer = agentExtension.create();
    const view = busyView();
    renderer.view?.(view);
    const first = renderer.event?.(delta('partial'), view)[0];
    expect(renderer.event?.(delta(' continuation'), view)[0]).toMatchObject({
      key: first?.key,
      append: true,
    });
    expect(
      renderer.view?.({ ...view, data: { ...view.data, lastReply: 'final', turnCount: 1 } })[0],
    ).toMatchObject({ key: first?.key, text: 'final' });
  });

  it('keeps interrupted and recovered partial blocks separate from later output', () => {
    const renderer = agentExtension.create();
    const view = busyView();
    renderer.view?.(view);
    const before = renderer.event?.(delta('interrupted'), view)[0];
    renderer.reset?.();
    const after = renderer.event?.(delta('new segment'), view)[0];
    expect(after?.key).not.toBe(before?.key);
    expect(after?.append).toBe(false);
    expect(
      renderer.view?.({ ...view, data: { ...view.data, lastReply: 'final', turnCount: 1 } })[0],
    ).toMatchObject({ key: after?.key, text: 'final' });
  });

  it('ends a stream on unchanged idle/error snapshots, including cancellation by another client', () => {
    const renderer = agentExtension.create();
    const view = busyView();
    renderer.view?.(view);
    const before = renderer.event?.(delta('failed partial'), view)[0];
    renderer.view?.({ ...view, state: 'idle' });
    renderer.view?.(view);
    const after = renderer.event?.(delta('next turn'), view)[0];
    expect(after?.key).not.toBe(before?.key);
    expect(after?.append).toBe(false);
  });

  it('uses STEER only for the public agent v1 compound turn state', () => {
    const renderer = agentExtension.create();
    expect(renderer.submit?.('next', busyView())).toEqual({ type: 'STEER', text: 'next' });
    for (const state of ['idle', 'starting', 'stopped', null, ['turn'], { other: 'turn' }]) {
      expect(renderer.submit?.('next', { ...agentView(), state })).toEqual({
        type: 'PROMPT',
        text: 'next',
      });
    }
  });
});
