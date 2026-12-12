export interface TransportOptions {
  readonly maxFrameBytes?: number | undefined;
  readonly maxOutputBytes?: number | undefined;
  readonly maxPending?: number | undefined;
  readonly maxSubscriptions?: number | undefined;
  readonly maxConnections?: number | undefined;
  readonly timeoutMs?: number | undefined;
}
export interface Limits {
  readonly maxFrameBytes: number;
  readonly maxOutputBytes: number;
  readonly maxPending: number;
  readonly maxSubscriptions: number;
  readonly maxConnections: number;
  readonly timeoutMs: number;
}
const defaults: Limits = {
  maxFrameBytes: 1024 * 1024,
  maxOutputBytes: 2 * 1024 * 1024,
  maxPending: 64,
  maxSubscriptions: 32,
  maxConnections: 32,
  timeoutMs: 30_000,
};
export const limitsFor = (options: TransportOptions = {}): Limits => {
  const limits = { ...defaults };
  for (const key of Object.keys(options) as (keyof Limits)[]) {
    const value = options[key];
    if (value === undefined) {
      continue;
    }
    if (!Number.isSafeInteger(value) || value < 1 || value > defaults[key]) {
      throw new RangeError(`Invalid transport limit: ${key}`);
    }
    limits[key] = value;
  }
  return limits;
};
export interface ServerHandle {
  readonly close: () => Promise<void>;
  readonly closed: Promise<void>;
}
