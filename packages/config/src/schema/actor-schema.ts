import { z } from 'zod';
import { type ConfigIssueContext, parseWithSchema } from './errors.ts';
import { type ToolReplayPolicy, toolReplayPolicySchema } from './tool-schema.ts';

export const actorIdSchema = z
  .string()
  .min(1)
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/, 'Actor id must start with a letter and use ASCII characters');

export const actorManifestSchema = z
  .object({
    id: actorIdSchema,
    description: z.string().min(1),
    entry: z.string().min(1),
    replay: toolReplayPolicySchema.default('unsafe'),
    tags: z.array(z.string().min(1)).default([]),
  })
  .strict();

export type ActorManifest = z.output<typeof actorManifestSchema>;

export const parseActorManifest = (
  input: unknown,
  context: ConfigIssueContext = {},
): ActorManifest => parseWithSchema(actorManifestSchema, input, context);

export const ZEDFLOW_REPLAY_POLICY = Symbol.for('zedflow.replayPolicy');

export type ReplayPolicyValue = ToolReplayPolicy;

export const tagActorReplayPolicy = <TLogic extends object>(
  logic: TLogic,
  policy: ReplayPolicyValue,
): TLogic => {
  Object.defineProperty(logic, ZEDFLOW_REPLAY_POLICY, {
    value: policy,
    enumerable: false,
    configurable: true,
  });
  return logic;
};

const readPolicyField = (value: unknown): ReplayPolicyValue | undefined => {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const policy = (value as Record<PropertyKey, unknown>)[ZEDFLOW_REPLAY_POLICY];
  return policy === 'safe' || policy === 'unsafe' ? policy : undefined;
};

export const readActorReplayPolicy = (target: unknown): ReplayPolicyValue | undefined => {
  const direct = readPolicyField(target);
  if (direct !== undefined) {
    return direct;
  }
  if (typeof target === 'object' && target !== null && 'logic' in target) {
    return readPolicyField((target as { readonly logic?: unknown }).logic);
  }
  return undefined;
};
