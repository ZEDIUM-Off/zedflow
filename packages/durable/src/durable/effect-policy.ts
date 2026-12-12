import { createHash } from 'node:crypto';
import { readActorReplayPolicy } from '@zf/config';
import type { AnyActor } from 'xstate';
import type { EffectJournalEntry, EffectReplayPolicy } from '../backends/contract.ts';

export type EffectInterruptionReason = 'interrupted' | 'restart_limit';

export interface EffectInterruptionContext {
  readonly actor: AnyActor;
  readonly effectKey: string;
  readonly reason: EffectInterruptionReason;
  readonly attempts: number;
  readonly partialOutput: string;
}

export interface EffectPolicyResolution {
  readonly policy: EffectReplayPolicy;
  readonly formatResumed?: (output: unknown, partialOutput: string) => unknown;
  readonly formatInterrupted?: (context: EffectInterruptionContext) => unknown;
}

export type EffectPolicyResolver = (actor: AnyActor) => EffectPolicyResolution | undefined;

export interface DurableEffectInterruptedErrorOptions {
  readonly reason: EffectInterruptionReason;
  readonly effectKey: string;
  readonly attempts: number;
  readonly partialOutput: string;
}

export class DurableEffectInterruptedError extends Error {
  public readonly reason: EffectInterruptionReason;
  public readonly effectKey: string;
  public readonly attempts: number;
  public readonly partialOutput: string;

  public constructor(options: DurableEffectInterruptedErrorOptions) {
    const detail =
      options.reason === 'restart_limit'
        ? `exceeded restart limit after ${String(options.attempts)} attempt(s)`
        : 'was interrupted before committing';
    super(`Durable effect "${options.effectKey}" ${detail}`);
    this.name = 'DurableEffectInterruptedError';
    this.reason = options.reason;
    this.effectKey = options.effectKey;
    this.attempts = options.attempts;
    this.partialOutput = options.partialOutput;
  }
}

const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalize(item));
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
      left.localeCompare(right),
    );
    return Object.fromEntries(entries.map(([key, item]) => [key, canonicalize(item)]));
  }
  return value;
};

export const stableStringify = (value: unknown): string =>
  JSON.stringify(canonicalize(value)) ?? 'undefined';

const readActorInput = (actor: AnyActor): unknown => {
  if (typeof actor.getSnapshot !== 'function') {
    return undefined;
  }
  const snapshot: unknown = actor.getSnapshot();
  if (typeof snapshot === 'object' && snapshot !== null && 'input' in snapshot) {
    return (snapshot as { readonly input?: unknown }).input;
  }
  return undefined;
};

export const computeEffectKey = (actor: AnyActor): string => {
  const input = readActorInput(actor);
  const inputHash =
    input === undefined
      ? 'none'
      : createHash('sha256').update(stableStringify(input)).digest('hex').slice(0, 12);
  return `logic:${actor.address}:${inputHash}`;
};

export const resolvePolicyForActor = (
  actor: AnyActor,
  resolver?: EffectPolicyResolver,
): EffectPolicyResolution => {
  const custom = resolver?.(actor);
  if (custom !== undefined) {
    return custom;
  }
  return { policy: readActorReplayPolicy(actor) ?? 'unsafe' };
};

interface SubscribableActor {
  readonly on: (
    type: string,
    handler: (event: unknown) => void,
  ) => { readonly unsubscribe: () => void } | undefined;
}

export const subscribeToolOutput = (
  actor: AnyActor,
  onChunk: (chunk: string) => void,
): (() => void) => {
  if (!('on' in actor && typeof (actor as { readonly on?: unknown }).on === 'function')) {
    return () => undefined;
  }
  const subscription = (actor as AnyActor & SubscribableActor).on(
    'tool.output',
    (event: unknown) => {
      if (typeof event === 'object' && event !== null && 'chunk' in event) {
        const chunk = (event as { readonly chunk?: unknown }).chunk;
        if (typeof chunk === 'string' && chunk.length > 0) {
          onChunk(chunk);
        }
      }
    },
  );
  return () => {
    subscription?.unsubscribe();
  };
};

export const makeFreshEntry = (
  key: string,
  recordedPolicy: EffectReplayPolicy,
  now: () => number,
): EffectJournalEntry => ({
  key,
  status: 'in_flight',
  recordedPolicy,
  attempts: 1,
  partialOutput: '',
  updatedAt: new Date(now()).toISOString(),
});

export const patchEntry = (
  entry: EffectJournalEntry,
  patch: Partial<EffectJournalEntry>,
  now: () => number,
): EffectJournalEntry => ({ ...entry, ...patch, updatedAt: new Date(now()).toISOString() });
