import type { ModelReference, StopReason } from '@zf/ai';
import type { ThinkingLevel } from '@zf/config';
import type { AssembledRequest, ImageAttachment, ModelToolCall } from '../request/pi-primitives.ts';

export type { ImageAttachment, ModelToolCall };

export type KitActorKind = 'modelCall' | 'classifyCall' | 'imageCall' | 'toolCall' | 'codeCall';

export interface ModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheRead: number;
  readonly cacheWrite: number;
  readonly totalTokens: number;
  readonly costUsd: number;
}

export type ModelCallDelta =
  | { readonly type: 'text_delta'; readonly delta: string }
  | { readonly type: 'thinking_delta'; readonly delta: string }
  | { readonly type: 'toolcall_delta'; readonly delta: string };

export interface ModelCallInput {
  readonly modelRef: ModelReference;
  readonly request: AssembledRequest;
  readonly temperature?: number;
  readonly maxTokens?: number;
  readonly thinkingLevel?: ThinkingLevel;
  readonly toolChoice?: 'auto' | 'none';
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ModelCallResult {
  readonly text: string;
  readonly thinking: string;
  readonly toolCalls: readonly ModelToolCall[];
  readonly usage: ModelUsage;
  readonly stopReason: StopReason;
  readonly modelRef: string;
  readonly responseId?: string;
  readonly errorMessage?: string;
}

export interface ClassifyCallInput {
  readonly modelRef: ModelReference;
  readonly prompt: string;
  readonly labels: readonly string[];
  readonly instructions?: string;
  readonly context?: Readonly<Record<string, unknown>>;
  readonly temperature?: number;
}

export interface ClassifyCallResult<TLabel extends string = string> {
  readonly label: TLabel;
  readonly usage?: ModelUsage;
  readonly confidence?: number;
  readonly probabilities?: Readonly<Record<string, number>>;
  readonly reasoning?: string;
  readonly raw: string;
  readonly modelRef: string;
}

export interface ImageCallInput {
  readonly modelRef: ModelReference;
  readonly prompt: string;
  readonly images?: readonly ImageAttachment[];
  readonly systemPrompt?: string;
  readonly maxTokens?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ImageCallResult {
  readonly text: string;
  readonly images: readonly ImageAttachment[];
  readonly stopReason: string;
  readonly modelRef: string;
  readonly usage?: ModelUsage;
  readonly errorMessage?: string;
}

export interface ToolCallInput {
  readonly toolCallId: string;
  readonly name: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly allowlist?: readonly string[];
}

export type ToolCallOutcome = 'completed' | 'failed' | 'interrupted' | 'restart_limit';

export interface ToolCallResult {
  readonly toolCallId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly outcome: ToolCallOutcome;
  readonly text: string;
  readonly output?: unknown;
  readonly error?: string;
  readonly durationMs: number;
}

const isPlainObject = (value: object): value is Record<string, unknown> => {
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const formatPath = (path: string): string => (path.length > 0 ? path : '<root>');

const assertPrimitiveSerializable = (value: unknown, path: string): void => {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error(`Non-serializable number (${String(value)}) at "${formatPath(path)}"`);
  }
  if (typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    return;
  }
  throw new Error(`Non-serializable value (${typeof value}) at "${formatPath(path)}"`);
};

const assertArraySerializable = (
  items: readonly unknown[],
  path: string,
  ancestors: Set<object>,
): void => {
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    if (item === undefined) {
      throw new Error(`Non-serializable undefined array item at "${path}[${String(index)}]"`);
    }
    checkSerializable(item, `${path}[${String(index)}]`, ancestors);
  }
};

const assertObjectSerializable = (
  record: Record<string, unknown>,
  path: string,
  ancestors: Set<object>,
): void => {
  for (const symbol of Object.getOwnPropertySymbols(record)) {
    throw new Error(`Non-serializable symbol key (${String(symbol)}) at "${formatPath(path)}"`);
  }
  for (const [key, nested] of Object.entries(record)) {
    if (nested !== undefined) {
      const nextPath = path.length > 0 ? `${path}.${key}` : key;
      checkSerializable(nested, nextPath, ancestors);
    }
  }
};

const checkContainerSerializable = (value: object, path: string, ancestors: Set<object>): void => {
  if (Array.isArray(value)) {
    assertArraySerializable(value, path, ancestors);
    return;
  }
  if (!isPlainObject(value)) {
    const ctorName = value.constructor?.name ?? 'Object';
    throw new Error(`Non-plain object instance (${ctorName}) at "${formatPath(path)}"`);
  }
  assertObjectSerializable(value, path, ancestors);
};

const checkSerializable = (value: unknown, path: string, ancestors: Set<object>): void => {
  if (value === null) {
    return;
  }
  if (typeof value !== 'object') {
    assertPrimitiveSerializable(value, path);
    return;
  }
  if (ancestors.has(value)) {
    throw new Error(`Circular reference detected at "${formatPath(path)}"`);
  }
  ancestors.add(value);
  try {
    checkContainerSerializable(value, path, ancestors);
  } finally {
    ancestors.delete(value);
  }
};

export const assertJsonSerializable = (value: unknown, path = ''): void => {
  checkSerializable(value, path, new Set<object>());
};
