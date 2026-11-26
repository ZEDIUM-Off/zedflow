const sensitiveKeyPattern =
  /(?:api[-_]?key|secret|token|password|passwd|credential|authorization|private[-_]?key)/i;

const redactedMarker = '[REDACTED]';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const isSensitiveKey = (key: string): boolean => sensitiveKeyPattern.test(key);

export const redactSensitive = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item));
  }
  if (!isPlainObject(value)) {
    return value;
  }
  const output: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value)) {
    output[key] = isSensitiveKey(key) ? redactedMarker : redactSensitive(nested);
  }
  return output;
};
