import type { PageRequest, PublicEvent } from '@zf/client';
import { z } from 'zod';
import type { CliFlags } from '../args/parser.ts';
export const inputFor = (raw: string | undefined): Record<string, unknown> =>
  raw === undefined ? {} : z.record(z.string(), z.unknown()).parse(JSON.parse(raw));
const eventSchema = z.object({ type: z.string().min(1) }).catchall(z.unknown());
export const statuses = z.enum(['running', 'waiting', 'done', 'error', 'stopped']);
export const page = ({ limit, cursor }: CliFlags): PageRequest => ({
  limit: limit ?? 50,
  ...(cursor !== undefined ? { cursor } : {}),
});
export const required = (value: string | undefined, what: string): string => {
  if (!value) {
    throw new Error(`Missing ${what}`);
  }
  return value;
};

export const eventFor = (flags: CliFlags): PublicEvent =>
  eventSchema.parse(JSON.parse(required(flags.event, '--event')));
