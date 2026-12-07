import type { AnyEventObject, TimerKey } from 'xstate';

export const MAX_HOST_TIMEOUT_MS = 2_147_483_647;

export interface TimerRecord {
  readonly id: string;
  readonly sourceAddress: string;
  readonly timer: TimerKey;
  readonly occurrence: number;
  readonly scheduledAt: number;
  readonly delay: number;
  readonly fired: boolean;
}

export interface DurableTimerSchedulerOptions {
  readonly now?: () => number;
  readonly live?: boolean;
  readonly onFire?: (record: TimerRecord) => void;
}

export const timerLogicalId = (sourceAddress: string, timer: TimerKey): string => {
  if ('id' in timer) {
    return `${sourceAddress}:id:${timer.id}`;
  }
  if ('seq' in timer) {
    return `${sourceAddress}:seq:${String(timer.seq)}`;
  }
  return `${sourceAddress}:event:${JSON.stringify(timer.event)}`;
};

export const toTimerEvent = (timer: TimerKey): AnyEventObject => ({
  type: 'xstate.timer',
  ...timer,
});

const compareTimerRecords = (left: TimerRecord, right: TimerRecord): number =>
  left.scheduledAt + left.delay - (right.scheduledAt + right.delay) ||
  left.id.localeCompare(right.id);

export class DurableTimerScheduler {
  public readonly isLive: boolean;
  readonly #now: () => number;
  readonly #onFire: ((record: TimerRecord) => void) | undefined;
  readonly #timers = new Map<string, TimerRecord>();
  readonly #handles = new Map<string, ReturnType<typeof setTimeout>>();

  public constructor(options: DurableTimerSchedulerOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.isLive = options.live ?? false;
    this.#onFire = options.onFire;
  }

  public schedule(sourceAddress: string, timer: TimerKey, delay: number): TimerRecord {
    const id = timerLogicalId(sourceAddress, timer);
    const occurrence = timer.occurrence ?? 0;
    const existing = this.#timers.get(id);
    if (existing !== undefined && !existing.fired && existing.occurrence === occurrence) {
      return existing;
    }
    this.#clearHostTimer(id);
    const record: TimerRecord = {
      id,
      sourceAddress,
      timer,
      occurrence,
      scheduledAt: this.#now(),
      delay: Math.max(0, delay),
      fired: false,
    };
    this.#timers.set(id, record);
    if (this.isLive) {
      this.#armHostTimer(record);
    }
    return record;
  }

  public cancel(sourceAddress: string, timer: TimerKey): boolean {
    const id = timerLogicalId(sourceAddress, timer);
    this.#clearHostTimer(id);
    return this.#timers.delete(id);
  }

  public cancelAll(sourceAddress: string): number {
    let removed = 0;
    for (const [id, record] of this.#timers) {
      if (record.sourceAddress === sourceAddress) {
        this.#clearHostTimer(id);
        this.#timers.delete(id);
        removed += 1;
      }
    }
    return removed;
  }

  public pending(): readonly TimerRecord[] {
    return [...this.#timers.values()].filter((record) => !record.fired).sort(compareTimerRecords);
  }

  public dueAt(now: number): readonly TimerRecord[] {
    return this.pending().filter((record) => record.scheduledAt + record.delay <= now);
  }

  public advanceTo(now: number): readonly TimerRecord[] {
    const due = this.dueAt(now);
    const firedRecords: TimerRecord[] = [];
    for (const record of due) {
      const firedRecord: TimerRecord = { ...record, fired: true };
      this.#timers.set(record.id, firedRecord);
      this.#clearHostTimer(record.id);
      firedRecords.push(firedRecord);
      this.#onFire?.(firedRecord);
    }
    return firedRecords;
  }

  public dispose(): void {
    for (const handle of this.#handles.values()) {
      clearTimeout(handle);
    }
    this.#handles.clear();
  }

  #armHostTimer(record: TimerRecord): void {
    const remaining = Math.max(0, record.scheduledAt + record.delay - this.#now());
    const chunked = remaining > MAX_HOST_TIMEOUT_MS;
    const handle = setTimeout(
      () => {
        this.#handles.delete(record.id);
        const current = this.#timers.get(record.id);
        if (current === undefined || current.fired || current.occurrence !== record.occurrence) {
          return;
        }
        if (chunked && current.scheduledAt + current.delay > this.#now()) {
          this.#armHostTimer(current);
          return;
        }
        const firedRecord: TimerRecord = { ...current, fired: true };
        this.#timers.set(record.id, firedRecord);
        this.#onFire?.(firedRecord);
      },
      chunked ? MAX_HOST_TIMEOUT_MS : remaining,
    );
    this.#handles.set(record.id, handle);
  }

  #clearHostTimer(id: string): void {
    const handle = this.#handles.get(id);
    if (handle !== undefined) {
      clearTimeout(handle);
      this.#handles.delete(id);
    }
  }
}
