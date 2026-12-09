import { isSensitiveKey } from '@zf/config';

export interface TracePayloadLimits {
  readonly maxStringLength?: number;
  readonly maxPayloadBytes?: number;
}

const marker = '[Truncated]';

export const readActorAddress = (value: unknown, fallback = 'unknown'): string => {
  if (typeof value !== 'object' || value === null) {
    return fallback;
  }
  const record = value as Record<string, unknown>;
  const address = record['address'] ?? record['id'];
  return typeof address === 'string' && address.length > 0 ? address : fallback;
};

const positiveLimit = (value: number, minimum: number): number => {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new Error(`Trace payload limit must be an integer >= ${String(minimum)}`);
  }
  return value;
};

const boundPayload = (value: unknown, maxBytes: number): unknown => {
  const raw = JSON.stringify(value) ?? 'null';
  const originalBytes = Buffer.byteLength(raw);
  if (originalBytes <= maxBytes) {
    return value;
  }
  let preview = raw.slice(0, Math.floor(maxBytes / 8));
  while (preview.length > 0) {
    const result = { truncated: true, originalBytes, preview: `${preview}${marker}` };
    if (Buffer.byteLength(JSON.stringify(result)) <= maxBytes) {
      return result;
    }
    preview = preview.slice(0, Math.floor(preview.length / 2));
  }
  return marker;
};

export class TracePayloadSanitizer {
  readonly #maxStringLength: number;
  readonly #maxPayloadBytes: number;
  readonly #seen = new WeakSet<object>();
  #remaining = 0;

  public constructor(limits: TracePayloadLimits = {}) {
    this.#maxStringLength = positiveLimit(limits.maxStringLength ?? 16_384, 1);
    this.#maxPayloadBytes = positiveLimit(limits.maxPayloadBytes ?? 65_536, 64);
  }

  public sanitize(value: unknown): unknown {
    this.#remaining = this.#maxPayloadBytes * 4;
    return boundPayload(this.#value(value, 0), this.#maxPayloadBytes);
  }

  #string(value: string): string {
    const limit = Math.min(this.#maxStringLength, Math.max(0, this.#remaining));
    const truncated = value.length > limit;
    const output = truncated ? `${value.slice(0, limit)}${marker}` : value;
    this.#remaining -= Buffer.byteLength(output) + 2;
    return output;
  }

  #primitive(value: unknown): unknown {
    this.#remaining -= 8;
    if (typeof value === 'string' || typeof value === 'bigint' || typeof value === 'symbol') {
      return this.#string(String(value));
    }
    return typeof value === 'function' ? '[Function]' : value;
  }

  #value(value: unknown, depth: number): unknown {
    if (this.#remaining <= 0) {
      return marker;
    }
    if (typeof value !== 'object' || value === null) {
      return this.#primitive(value);
    }
    if (depth > 10 || this.#seen.has(value)) {
      return depth > 10 ? '[MaxDepth]' : '[Circular]';
    }
    this.#seen.add(value);
    const result = this.#object(value as Record<string, unknown>, depth);
    this.#seen.delete(value);
    return result;
  }

  #object(value: Record<string, unknown>, depth: number): unknown {
    if (value instanceof Error) {
      return { name: this.#string(value.name), message: this.#string(value.message) };
    }
    if (typeof value['send'] === 'function' && typeof value['getSnapshot'] === 'function') {
      return { '@actor': this.#string(readActorAddress(value)) };
    }
    return Array.isArray(value) ? this.#array(value, depth) : this.#record(value, depth);
  }

  #array(value: readonly unknown[], depth: number): unknown[] {
    const output: unknown[] = [];
    for (const nested of value) {
      output.push(this.#value(nested, depth + 1));
      if (this.#remaining <= 0) {
        output.push(marker);
        break;
      }
    }
    return output;
  }

  #record(value: Record<string, unknown>, depth: number): Record<string, unknown> {
    const output: Record<string, unknown> = {};
    for (const key in value) {
      if (Object.hasOwn(value, key)) {
        Object.defineProperty(output, this.#string(key), {
          value: isSensitiveKey(key) ? '[REDACTED]' : this.#value(value[key], depth + 1),
          enumerable: true,
          configurable: true,
        });
      }
      if (this.#remaining <= 0) {
        output['@truncated'] = marker;
        break;
      }
    }
    return output;
  }
}
