import { extractDiagnosticError, ModelsError } from '@earendil-works/pi-ai';
import type { CredentialBarrier } from './credential-barrier.ts';

export type ProviderErrorKind =
  | 'auth'
  | 'rate_limit'
  | 'timeout'
  | 'network'
  | 'overloaded'
  | 'context_overflow'
  | 'invalid_request'
  | 'aborted'
  | 'provider'
  | 'unknown';

export interface ProviderDiagnostic {
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;
  readonly message: string;
  readonly provider?: string;
  readonly status?: number;
  readonly code?: string;
}

interface ClassificationRule {
  readonly pattern: RegExp;
  readonly kind: ProviderErrorKind;
  readonly retryable: boolean;
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi,
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\b(api[-_]?key|token|secret|password|authorization)\s*[:=]\s*[^\s,;]+/gi,
];

const MESSAGE_RULES: readonly ClassificationRule[] = [
  { pattern: /\b(?:abort|aborted|cancelled|canceled)\b/i, kind: 'aborted', retryable: false },
  {
    pattern: /context.*(?:length|window|overflow)|too many tokens|maximum context/i,
    kind: 'context_overflow',
    retryable: false,
  },
  {
    pattern: /unauthorized|forbidden|invalid.?api.?key|authentication|invalid_grant/i,
    kind: 'auth',
    retryable: false,
  },
  { pattern: /rate.?limit|too many requests|429/i, kind: 'rate_limit', retryable: true },
  {
    pattern: /overloaded|service unavailable|\b529\b|\b503\b/i,
    kind: 'overloaded',
    retryable: true,
  },
  { pattern: /timeout|timed out|etimedout|deadline/i, kind: 'timeout', retryable: true },
  {
    pattern: /econnrefused|econnreset|enotfound|fetch failed|socket hang up|network/i,
    kind: 'network',
    retryable: true,
  },
  { pattern: /invalid.?request|bad request|malformed/i, kind: 'invalid_request', retryable: false },
];

const STATUS_MAP: ReadonlyMap<
  number,
  { readonly kind: ProviderErrorKind; readonly retryable: boolean }
> = new Map([
  [400, { kind: 'invalid_request', retryable: false }],
  [401, { kind: 'auth', retryable: false }],
  [403, { kind: 'auth', retryable: false }],
  [408, { kind: 'timeout', retryable: true }],
  [422, { kind: 'invalid_request', retryable: false }],
  [429, { kind: 'rate_limit', retryable: true }],
  [502, { kind: 'provider', retryable: true }],
  [503, { kind: 'overloaded', retryable: true }],
  [504, { kind: 'timeout', retryable: true }],
  [529, { kind: 'overloaded', retryable: true }],
]);

const readNumberProp = (error: unknown, key: string): number | undefined => {
  if (typeof error !== 'object' || error === null || !(key in error)) {
    return undefined;
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

const readStringProp = (error: unknown, key: string): string | undefined => {
  if (typeof error !== 'object' || error === null || !(key in error)) {
    return undefined;
  }
  const value = (error as Record<string, unknown>)[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
};

const classifyByStatus = (
  status: number | undefined,
): { readonly kind: ProviderErrorKind; readonly retryable: boolean } | undefined => {
  if (status === undefined) {
    return undefined;
  }
  const direct = STATUS_MAP.get(status);
  if (direct !== undefined) {
    return direct;
  }
  return status >= 500 && status <= 599 ? { kind: 'provider', retryable: true } : undefined;
};

const classifyModelsError = (
  error: ModelsError,
): { readonly kind: ProviderErrorKind; readonly retryable: boolean } => {
  if (error.code === 'auth' || error.code === 'oauth') {
    return { kind: 'auth', retryable: false };
  }
  if (error.code === 'stream') {
    return { kind: 'provider', retryable: true };
  }
  return { kind: 'provider', retryable: false };
};

const matchClassification = (
  error: unknown,
  status: number | undefined,
  text: string,
): { readonly kind: ProviderErrorKind; readonly retryable: boolean } => {
  if (error instanceof ModelsError) {
    return classifyModelsError(error);
  }
  const fromStatus = classifyByStatus(status);
  if (fromStatus !== undefined) {
    return fromStatus;
  }
  const fromText = MESSAGE_RULES.find((rule) => rule.pattern.test(text));
  return fromText !== undefined
    ? { kind: fromText.kind, retryable: fromText.retryable }
    : { kind: 'unknown', retryable: false };
};

export const scrubErrorMessage = (message: string, barrier?: CredentialBarrier): string => {
  let clean = message;
  for (const pattern of SECRET_PATTERNS) {
    clean = clean.replace(pattern, '[REDACTED]');
  }
  if (barrier !== undefined) {
    const scrubbed = barrier.sanitizeForTrace(clean);
    return typeof scrubbed === 'string' ? scrubbed : clean;
  }
  return clean;
};

const extractErrorMeta = (
  error: unknown,
  provider: string | undefined,
  code: string | number | undefined,
): Pick<ProviderDiagnostic, 'provider' | 'status' | 'code'> => {
  const status = readNumberProp(error, 'status') ?? readNumberProp(error, 'statusCode');
  const resolvedProvider = provider ?? readStringProp(error, 'provider');
  return {
    ...(resolvedProvider !== undefined ? { provider: resolvedProvider } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(code !== undefined ? { code: String(code) } : {}),
  };
};

export const classifyProviderError = (
  error: unknown,
  provider?: string,
  barrier?: CredentialBarrier,
): ProviderDiagnostic => {
  const info = extractDiagnosticError(error);
  const meta = extractErrorMeta(error, provider, info.code);
  const probe = [info.name, meta.code, info.message].filter(Boolean).join(' ');
  const classified = matchClassification(error, meta.status, probe);
  return {
    kind: classified.kind,
    retryable: classified.retryable,
    message: scrubErrorMessage(info.message, barrier),
    ...meta,
  };
};
