import type { Api, CredentialBarrier, Model, Models, ModelsSimpleStreamOptions } from '@zf/ai';
import type { ModelCallResult, ModelUsage } from './types.ts';

export type ModelCallStreamTarget = Pick<Models, 'streamSimple'>;

export interface ModelCallAuthOverrides {
  readonly apiKey?: string;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface ModelCallAuthError {
  readonly stopReason: 'error' | 'aborted';
  readonly errorMessage: string;
}

export interface ModelCallCredentialSnapshot {
  readonly credentials?: CredentialBarrier;
  readonly authOverrides?: ModelCallAuthOverrides;
  readonly authError?: ModelCallAuthError;
  readonly streamTarget?: ModelCallStreamTarget;
}

export interface ModelCallCredentialRequest {
  readonly model: Model<Api>;
  readonly signal?: AbortSignal;
}

export type ModelCallCredentialResolver = (
  request: ModelCallCredentialRequest,
) => Promise<ModelCallCredentialSnapshot | undefined>;

const ZERO_USAGE: ModelUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  costUsd: 0,
};

export const sanitizeModelText = (
  text: string,
  credentials: CredentialBarrier | undefined,
): string => {
  if (credentials === undefined) {
    return text;
  }
  const sanitized = credentials.sanitizeForTrace(text);
  if (typeof sanitized !== 'string') {
    throw new TypeError('Credential sanitizer must return text');
  }
  return sanitized;
};

const sanitizeErrorValue = (
  error: unknown,
  credentials: CredentialBarrier,
  seen: WeakSet<object>,
): unknown => {
  if (typeof error === 'string') {
    return sanitizeModelText(error, credentials);
  }
  if (!(error instanceof Error) || seen.has(error)) {
    return error;
  }
  seen.add(error);
  const sanitized = sanitizeModelText(error.message, credentials);
  const cause =
    error.cause !== undefined ? sanitizeErrorValue(error.cause, credentials, seen) : undefined;
  if (sanitized === error.message && cause === error.cause) {
    return error;
  }
  const copy = cause !== undefined ? new Error(sanitized, { cause }) : new Error(sanitized);
  copy.name = error.name;
  return copy;
};

export const sanitizeModelError = (
  error: unknown,
  credentials: CredentialBarrier | undefined,
): unknown =>
  credentials === undefined ? error : sanitizeErrorValue(error, credentials, new WeakSet());

export const resolveStaticCredentials = (
  credentials: CredentialBarrier | undefined,
  provider: string,
): ModelCallCredentialSnapshot | undefined => {
  if (credentials === undefined) {
    return undefined;
  }
  const secret = credentials.resolve(provider);
  if (secret === undefined) {
    return { credentials };
  }
  const apiKey = secret.apiKey ?? secret.token ?? secret.access;
  const authOverrides: ModelCallAuthOverrides = {
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(secret.headers !== undefined ? { headers: { ...secret.headers } } : {}),
  };
  return { credentials, authOverrides };
};

export const buildAuthStreamOptions = (
  signal: AbortSignal | undefined,
  authOverrides: ModelCallAuthOverrides | undefined,
): ModelsSimpleStreamOptions => {
  const result: ModelsSimpleStreamOptions = signal !== undefined ? { signal } : {};
  if (authOverrides?.apiKey !== undefined) {
    result.apiKey = authOverrides.apiKey;
  }
  if (authOverrides?.headers !== undefined) {
    result.headers = { ...authOverrides.headers };
  }
  return result;
};

export const buildAuthFailureResult = (
  modelRef: string,
  authError: ModelCallAuthError,
  credentials: CredentialBarrier | undefined,
): ModelCallResult => ({
  text: '',
  thinking: '',
  toolCalls: [],
  usage: ZERO_USAGE,
  stopReason: authError.stopReason,
  modelRef,
  errorMessage: sanitizeModelText(authError.errorMessage, credentials),
});
