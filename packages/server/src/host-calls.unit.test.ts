import { describe, expect, it } from 'vite-plus/test';
import { invoke, validateCall, validateIdentity } from './host-calls.ts';
import { createFakeHost, runInfo, snapshot, target } from '../tests/support/fake-host.ts';

describe('host call boundary', () => {
  it('only dispatches registered methods with validated params', () => {
    expect(validateCall('run/read', target)).toBe('run/read');
    expect(() => validateCall('eval', {})).toThrow('Method not found');
    expect(() => validateCall('run/read', { ...target, path: '/private' })).toThrow(
      'Invalid params',
    );
  });
  it('keeps unavailable mutations unavailable', async () => {
    await expect(
      invoke(createFakeHost(false).host, 'run/send', {
        ...target,
        requestId: 'x',
        event: { type: 'ADD' },
      }),
    ).rejects.toMatchObject({ code: -32601 });
  });
  it('preserves the host receiver for optional methods', async () => {
    const fake = createFakeHost(false);
    const host = Object.assign(new QueryHost(), fake.host);
    expect(await invoke(host, 'run/query', { ...target, limit: 1, name: 'value' })).toEqual({
      items: ['receiver'],
    });
  });
  it.each(['run/read', 'run/resume'] as const)('rejects mismatched identity in %s', (method) => {
    expect(() =>
      validateIdentity(
        method,
        target,
        method === 'run/read'
          ? { ...snapshot(), runId: 'other' }
          : { ...runInfo(), projectId: 'other' },
      ),
    ).toThrow('identity');
  });
  it('rejects cross-project runs and oversized finite pages', () => {
    expect(() =>
      validateIdentity(
        'runs/list',
        { projectId: 'project', limit: 1 },
        { items: [{ ...runInfo(), projectId: 'other' }] },
      ),
    ).toThrow('identity');
    expect(() =>
      validateIdentity(
        'runs/list',
        { projectId: 'project', limit: 1 },
        { items: [runInfo(), runInfo()] },
      ),
    ).toThrow('limit');
    expect(() =>
      validateIdentity('run/query', { ...target, name: 'count', limit: 1 }, { items: [1, 2] }),
    ).toThrow('limit');
  });
  it('checks project and registered machine identity on start results', () => {
    const params = { projectId: 'project', machineId: 'counter', requestId: 'x' };
    expect(() =>
      validateIdentity('run/start', params, { ...runInfo(), machineId: 'other' }),
    ).toThrow('identity');
    expect(() => validateIdentity('run/start', params, runInfo())).not.toThrow();
  });
  it('rejects implicit native context and nonportable projected results', async () => {
    const fake = createFakeHost();
    await expect(
      invoke(
        { ...fake.host, read: async () => ({ ...snapshot(), context: {} }) },
        'run/read',
        target,
      ),
    ).rejects.toThrow();
    await expect(
      invoke(
        { ...fake.host, read: async () => ({ ...snapshot(), data: { date: new Date() } }) },
        'run/read',
        target,
      ),
    ).rejects.toThrow('Non-JSON');
  });
});

class QueryHost {
  public readonly value = 'receiver';
  public async query(): Promise<{ items: string[] }> {
    return { items: [this.value] };
  }
}
