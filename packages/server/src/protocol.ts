import { z } from 'zod';
import * as dto from './values.ts';

export const PROTOCOL_VERSION = '1';
export const optionalMethods = ['query', 'check', 'send', 'start', 'resume'] as const;
export const capability = z.enum(optionalMethods);
export const capabilities = z.array(capability).max(optionalMethods.length);
export const target = z.strictObject({ projectId: dto.id, runId: dto.id });
const pagination = { limit: z.number().int().min(1).max(1000), cursor: dto.id.optional() };
const eventRequest = target.extend({ event: dto.event });
export const requests = {
  initialize: z.strictObject({ protocolVersion: z.literal(PROTOCOL_VERSION) }),
  'projects/list': z.strictObject({}),
  'machines/list': z.strictObject({ projectId: dto.id }),
  'runs/list': z.strictObject({
    projectId: dto.id,
    ...pagination,
    machineId: dto.id.optional(),
    parentRunId: dto.id.optional(),
    status: dto.status.optional(),
  }),
  'run/read': target,
  'run/check': eventRequest,
  'run/query': target.extend({ ...pagination, name: dto.id, args: dto.record.optional() }),
  'run/start': z.strictObject({
    projectId: dto.id,
    machineId: dto.id,
    requestId: dto.id,
    input: dto.record.optional(),
  }),
  'run/resume': target,
  'run/send': eventRequest.extend({ requestId: dto.id }),
  'run/subscribe': target.extend({ subscriptionId: dto.id }),
  'run/unsubscribe': z.strictObject({ subscriptionId: dto.id }),
};
export const results = {
  initialize: z.strictObject({ protocolVersion: z.literal(PROTOCOL_VERSION), capabilities }),
  'projects/list': z.array(dto.project).max(1000),
  'machines/list': z.array(dto.machine).max(1000),
  'runs/list': dto.page(dto.run),
  'run/read': dto.view,
  'run/check': dto.check,
  'run/query': dto.page(z.json()),
  'run/start': dto.run,
  'run/resume': dto.run,
  'run/send': dto.send,
  'run/subscribe': z.strictObject({ subscriptionId: dto.id }),
  'run/unsubscribe': z.strictObject({}),
};
export type Method = keyof typeof requests;
export const request = z.strictObject({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string().min(1).max(1024), dto.revision]),
  method: z.string().min(1).max(128),
  params: z.unknown(),
});
export type Request = z.infer<typeof request>;
export const response = z.union([
  z.strictObject({ jsonrpc: z.literal('2.0'), id: dto.revision, result: z.unknown() }),
  z.strictObject({
    jsonrpc: z.literal('2.0'),
    id: dto.revision,
    error: z.strictObject({ code: z.number().int(), message: z.string() }),
  }),
]);
export const notification = z.strictObject({
  jsonrpc: z.literal('2.0'),
  method: z.literal('run/update'),
  params: z.strictObject({
    subscriptionId: dto.id,
    sequence: dto.revision.min(1),
    update: dto.update,
  }),
});
export class RpcError extends Error {
  public readonly code: number;
  public constructor(code: number, message: string) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
  }
}
export const isMethod = (method: string): method is Method => Object.hasOwn(requests, method);
export const parse = <T>(schema: z.ZodType, value: unknown): T => schema.parse(value) as T;
