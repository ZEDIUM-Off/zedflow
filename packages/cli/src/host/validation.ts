import {
  MAX_QUERY_LIMIT,
  type CheckResult,
  type Page,
  type PageRequest,
  type PublicEvent,
} from '@zf/client';
import type { AnyActorLogic } from 'xstate';
import { isRecord } from '../loader/ts-loader.ts';

export const pageOffset = (request: PageRequest): number => {
  validateLimit(request.limit);
  const offset = request.cursor === undefined ? 0 : Number(request.cursor);
  if (!Number.isSafeInteger(offset) || offset < 0 || String(offset) !== (request.cursor ?? '0')) {
    throw new Error('Invalid cursor');
  }
  return offset;
};

export const pageItems = <Item>(items: readonly Item[], request: PageRequest): Page<Item> => {
  const offset = pageOffset(request);
  const end = offset + request.limit;
  return {
    items: items.slice(offset, end),
    ...(end < items.length ? { nextCursor: String(end) } : {}),
  };
};

export const requireRequestId = (requestId: string): void => {
  if (typeof requestId !== 'string' || requestId.length === 0) {
    throw new Error('A non-empty requestId is required');
  }
};

export const requireIdentity = (logic: AnyActorLogic, machineId: string): void => {
  if (!('id' in logic) || logic.id !== machineId) {
    throw new Error(`Registered machine "${machineId}" differs from logic identity`);
  }
};

export const emptyInput = (input: unknown): Readonly<Record<string, unknown>> => {
  if (!isRecord(input) || Object.keys(input).length !== 0) {
    throw new Error('This machine accepts only empty input');
  }
  return {};
};

export const requirePublicEvent = (
  events: Readonly<Record<string, unknown>>,
  event: PublicEvent,
): PublicEvent => {
  if (!Object.hasOwn(events, event.type)) {
    throw new Error('Event is not declared in the client contract');
  }
  return event;
};

export const validateLimit = (limit: number): void => {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_QUERY_LIMIT) {
    throw new RangeError(`limit must be between 1 and ${MAX_QUERY_LIMIT}`);
  }
};

/** Native rejection payloads are not implicitly part of the public projection. */
export const publicCheck = (result: CheckResult | { readonly status: 'rejected' }): CheckResult => {
  if (result.status === 'rejected' || result.status === 'partial') {
    return {
      status: result.status,
      rejections: [{ source: 'machine', reasons: [{ type: 'rejected' }] }],
    };
  }
  return { status: result.status };
};
