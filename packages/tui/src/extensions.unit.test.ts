import { describe, expect, it, vi } from 'vite-plus/test';
import { Extensions } from './extensions.ts';
import type { TuiExtension, TuiRenderer } from './types.ts';
import { agentView } from '../tests/support/fake-client.ts';

const extension = (id: string, renderer: TuiRenderer): TuiExtension => ({
  id,
  create: () => renderer,
});
const fail = (): never => {
  throw new Error('unexpected shape\u001b[2J');
};
const view = () => ({
  ...agentView(),
  contract: { id: 'custom', version: 1, events: {}, queries: [] },
});

describe('Extensions local fault isolation', () => {
  it('isolates view and event throws while preserving healthy namespaced blocks', () => {
    const extensions = new Extensions([
      extension('broken', { view: fail, event: fail }),
      extension('healthy', {
        view: () => [{ key: 'panel', text: 'view' }],
        event: () => [{ key: 'panel', text: 'event' }],
      }),
    ]);
    expect(extensions.view(view())).toEqual([
      { key: 'broken:error', text: 'Extension broken: unexpected shape[2J' },
      { key: 'healthy:panel', text: 'view' },
    ]);
    expect(extensions.event({ type: 'CUSTOM' }, view())).toEqual([
      { key: 'broken:error', text: 'Extension broken: unexpected shape[2J' },
      { key: 'healthy:panel', text: 'event' },
    ]);
  });

  it('isolates throwing match predicates and factories', () => {
    const extensions = new Extensions([
      { ...extension('match', {}), match: { state: fail } },
      { id: 'factory', create: fail },
      extension('healthy', { view: () => [{ text: 'still here' }] }),
    ]);
    const blocks = extensions.view(view());
    expect(blocks.map(({ text }) => text)).toEqual([
      'Extension match: unexpected shape[2J',
      'Extension factory: unexpected shape[2J',
      'still here',
    ]);
  });

  it('resets every renderer even when a reset throws', () => {
    const reset = vi.fn();
    const extensions = new Extensions([
      extension('broken', { reset: fail }),
      extension('healthy', { reset }),
    ]);
    expect(extensions.reset()).toEqual([
      { key: 'broken:error', text: 'Extension broken: unexpected shape[2J' },
    ]);
    expect(reset).toHaveBeenCalledOnce();
  });

  it('rejects only the failed submission rather than silently dispatching through another renderer', () => {
    const submit = vi.fn(() => ({ type: 'CUSTOM' }));
    const extensions = new Extensions([
      extension('broken', { submit: fail }),
      extension('healthy', { submit }),
    ]);
    expect(() => extensions.submit('hello', view())).toThrow('Extension broken: unexpected shape');
    expect(submit).not.toHaveBeenCalled();
    expect(extensions.view(view())).toEqual([
      { key: 'projection', text: JSON.stringify(view().data, null, 2) },
    ]);
  });

  it('retains matching, fallback, and reserved-id behavior', () => {
    const extensions = new Extensions([
      { ...extension('other', { view: fail }), match: { machineId: 'other' } },
    ]);
    expect(extensions.view(view())).toEqual([
      { key: 'projection', text: JSON.stringify(view().data, null, 2) },
    ]);
    expect(extensions.event({ type: 'CUSTOM' }, view())[0]?.text).toContain('CUSTOM');
    expect(() => new Extensions([extension('agent', {})])).toThrow('agent is reserved');
  });
});
