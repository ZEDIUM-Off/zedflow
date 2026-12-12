export interface TransportOptions {
  readonly maxFrameBytes?: number;
  readonly maxOutputBytes?: number;
  readonly maxPending?: number;
  readonly maxSubscriptions?: number;
  readonly maxConnections?: number;
  readonly timeoutMs?: number;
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
  const limits = { ...defaults, ...options };
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isSafeInteger(value) || value < 1 || value > defaults[key as keyof Limits]) {
      throw new RangeError(`Invalid transport limit: ${key}`);
    }
  }
  return limits;
};
export interface ServerHandle {
  readonly close: () => Promise<void>;
  readonly closed: Promise<void>;
}
