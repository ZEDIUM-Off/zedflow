import { z } from 'zod';

export const toolNameSchema = z
  .string()
  .min(1)
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/, 'Tool name must start with a letter and use ASCII characters');

export const toolReplayPolicySchema = z.enum(['safe', 'unsafe']);

export type ToolReplayPolicy = z.output<typeof toolReplayPolicySchema>;
export type ReplayPolicyValue = ToolReplayPolicy;

export const ZEDFLOW_REPLAY_POLICY = Symbol.for('zedflow.replayPolicy');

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
  const policy: unknown = Reflect.get(value, ZEDFLOW_REPLAY_POLICY);
  return policy === 'safe' || policy === 'unsafe' ? policy : undefined;
};

export const readActorReplayPolicy = (target: unknown): ReplayPolicyValue | undefined => {
  const direct = readPolicyField(target);
  if (direct !== undefined) {
    return direct;
  }
  if (typeof target === 'object' && target !== null && 'logic' in target) {
    return readPolicyField(Reflect.get(target, 'logic'));
  }
  return undefined;
};
