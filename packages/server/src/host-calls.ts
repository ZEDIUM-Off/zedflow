import type {
  ProjectTarget,
  Page,
  RunInfo,
  RunFilter,
  RunQuery,
  RunTarget,
  SendRequest,
  StartRequest,
  ZedflowClient,
} from '@zf/client';
import { isMethod, parse, requests, results, RpcError, type Method } from './protocol.ts';
import { assertPortable } from './values.ts';

type CheckRequest = Omit<SendRequest, 'requestId'>;

export const validateCall = (method: string, params: unknown): Method => {
  if (!isMethod(method)) {
    throw new RpcError(-32601, 'Method not found');
  }
  if (!requests[method].safeParse(params).success) {
    throw new RpcError(-32602, 'Invalid params');
  }
  return method;
};

export const invoke = async (
  host: ZedflowClient,
  method: Method,
  params: unknown,
): Promise<unknown> => {
  const calls: Partial<Record<Method, () => Promise<unknown>>> = {
    'projects/list': () => host.projects(),
    'machines/list': () => host.machines(parse<ProjectTarget>(requests[method], params)),
    'runs/list': () => host.runs(parse<RunFilter>(requests[method], params)),
    'run/read': () => host.read(parse<RunTarget>(requests[method], params)),
    'run/query': () => required(host.query).call(host, parse<RunQuery>(requests[method], params)),
    'run/check': () =>
      required(host.check).call(host, parse<CheckRequest>(requests[method], params)),
    'run/send': () => required(host.send).call(host, parse<SendRequest>(requests[method], params)),
    'run/start': () =>
      required(host.start).call(host, parse<StartRequest>(requests[method], params)),
    'run/resume': () =>
      required(host.resume).call(host, parse<RunTarget>(requests[method], params)),
  };
  const call = calls[method];
  if (!call) {
    throw new RpcError(-32601, 'Method not found');
  }
  const value = await call();
  assertPortable(value);
  results[method].parse(value);
  validateIdentity(method, params, value);
  return value;
};

const required = <T>(operation: T | undefined): T => {
  if (!operation) {
    throw new RpcError(-32601, 'Capability unavailable');
  }
  return operation;
};

/** A host cannot accidentally answer a scoped request using another run's projection. */
export const validateIdentity = (method: Method, params: unknown, value: unknown): void => {
  validatePage(method, params, value);
  if (method === 'run/start') {
    validateStart(params, value);
  }
  if (method === 'run/read' || method === 'run/resume') {
    const expected = parse<RunTarget>(requests[method], params);
    const actual = parse<RunTarget>(results[method], value);
    if (expected.projectId !== actual.projectId || expected.runId !== actual.runId) {
      throw new Error('Mismatched run identity');
    }
  }
};

const validatePage = (method: Method, params: unknown, value: unknown): void => {
  if (method !== 'runs/list' && method !== 'run/query') {
    return;
  }
  const expected = parse<{ projectId: string; limit: number }>(requests[method], params);
  const page = parse<Page<unknown>>(results[method], value);
  if (page.items.length > expected.limit) {
    throw new Error('Page exceeds requested limit');
  }
  if (
    method === 'runs/list' &&
    parse<Page<RunInfo>>(results['runs/list'], value).items.some(
      (run) => run.projectId !== expected.projectId,
    )
  ) {
    throw new Error('Mismatched project identity');
  }
};
const validateStart = (params: unknown, value: unknown): void => {
  const expected = parse<StartRequest>(requests['run/start'], params);
  const actual = parse<RunInfo>(results['run/start'], value);
  if (expected.projectId !== actual.projectId || expected.machineId !== actual.machineId) {
    throw new Error('Mismatched start identity');
  }
};
