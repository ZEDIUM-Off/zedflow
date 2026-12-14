import { describe, expect, it } from 'vite-plus/test';
import { isMethod, notification, request, requests, results } from './protocol.ts';

describe('ZCP 0.2.0 JSON-RPC profile', () => {
  it.each(['constructor', '__proto__', 'toString', 'eval', 'run/delete', 'projects/list'])(
    'does not expose JS or unregistered method %s',
    (method) => {
      expect(isMethod(method)).toBe(false);
    },
  );
  it('accepts only versioned single requests with bounded string or safe numeric ids', () => {
    const valid = { jsonrpc: '2.0', id: 'opaque', method: 'roots/list', params: {} };
    expect(request.safeParse(valid).success).toBe(true);
    expect(request.safeParse({ ...valid, id: null }).success).toBe(false);
    expect(request.safeParse({ ...valid, id: 1.1 }).success).toBe(false);
    expect(request.safeParse({ ...valid, jsonrpc: '1.0' }).success).toBe(false);
    expect(request.safeParse([valid]).success).toBe(false);
    const { id: _id, ...clientNotification } = valid;
    expect(request.safeParse(clientNotification).success).toBe(false);
  });
  it('requires exact version 0.2.0 and negotiates only registered capabilities', () => {
    expect(requests.initialize.safeParse({ protocolVersion: '0.2.0' }).success).toBe(true);
    expect(requests.initialize.safeParse({ protocolVersion: '1' }).success).toBe(false);
    expect(requests.initialize.safeParse({ protocolVersion: '2' }).success).toBe(false);
    expect(
      results.initialize.safeParse({ protocolVersion: '0.2.0', capabilities: ['send', 'query'] })
        .success,
    ).toBe(true);
    expect(
      results.initialize.safeParse({ protocolVersion: '1', capabilities: ['send'] }).success,
    ).toBe(false);
    expect(
      results.initialize.safeParse({ protocolVersion: '0.2.0', capabilities: ['eval'] }).success,
    ).toBe(false);
  });
  it('rejects legacy projectId, arbitrary paths, code and unbounded list parameters', () => {
    expect(requests['machines/list'].safeParse({ projectId: 'p' }).success).toBe(false);
    expect(requests['machines/list'].safeParse({ rootId: 'r', path: '/private' }).success).toBe(
      false,
    );
    expect(requests['runs/list'].safeParse({ rootId: 'r', limit: 1001 }).success).toBe(false);
    expect(
      requests['run/start'].safeParse({ rootId: 'r', machineId: 'm', requestId: 'x', js: '1+1' })
        .success,
    ).toBe(false);
  });
  it('reserves the sole notification shape for sequenced run updates', () => {
    expect(notification.safeParse({ jsonrpc: '2.0', method: 'log', params: {} }).success).toBe(
      false,
    );
    expect(
      notification.safeParse({
        jsonrpc: '2.0',
        method: 'run/update',
        params: { subscriptionId: 's', sequence: 0, update: { type: 'gap', dropped: 1 } },
      }).success,
    ).toBe(false);
  });
});
