const sensitiveKeyPattern =
  /(?:api[-_]?key|secret|token|password|passwd|credential|authorization|private[-_]?key)/i;

const tokenCountKeyPattern =
  /^(?:input|output|total|max|prompt|completion|cache[-_]?read|cache[-_]?write)[-_]?tokens$/i;

const redactedMarker = '[REDACTED]';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonNumericTokenCount = (key: string, value: unknown): boolean =>
  tokenCountKeyPattern.test(key) && typeof value !== 'number' && value !== null;

export const isSensitiveKey = (key: string): boolean =>
  !tokenCountKeyPattern.test(key) && sensitiveKeyPattern.test(key);

export const redactSensitive = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    output[key] =
      isSensitiveKey(key) || isNonNumericTokenCount(key, nested)
        ? redactedMarker
        : redactSensitive(nested);
  }
  return output;
};
