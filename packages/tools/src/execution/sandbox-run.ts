import {
  CodemodeSandbox,
  type CodemodeHostCall,
  type CodemodeResult,
  type CodemodeOutcome,
  type CodemodeRun,
  type CodemodeRunOptions,
} from '@earendil-works/pi-codemode';
import type { ExecutionEnvironment } from './environment.ts';
import type { CommittedDelivery, ExecutionJournal, JournalHeader } from './journal.ts';
import type { ExecutionLifetime } from './lifetime.ts';
import { RunInterrupted } from './interruption.ts';
import type { CodeExecutionOptions } from './options.ts';

export interface DeliveredOutcome {
  readonly call: CodemodeHostCall;
  readonly outcome: CodemodeOutcome;
  readonly durationMs: number;
}

export interface CompletedExecution {
  readonly result: CodemodeResult;
  readonly deliveries: readonly DeliveredOutcome[];
}

const concurrent = (
  call: CodemodeHostCall,
  environment: ExecutionEnvironment,
  options: CodeExecutionOptions,
): boolean =>
  environment.policies.get(`${call.target}:${call.name}`) === 'safe' &&
  options.concurrent?.(call.name) === true;

/** Serial delivery makes call IDs also the durable delivery sequence, including parallel calls. */
export class JournaledSandboxRun {
  readonly #options: CodeExecutionOptions;
  readonly #environment: ExecutionEnvironment;
  readonly #journal: ExecutionJournal;
  readonly #lifetime: ExecutionLifetime;
  readonly #deliveries: DeliveredOutcome[] = [];
  readonly #effects = new AbortController();
  readonly #unsafeInFlight = new Set<number>();
  #queue: Promise<void> = Promise.resolve();
  #verification: Promise<void> | undefined;
  #run: CodemodeRun | undefined;
  #issued = 0;
  #now = 0;
  #settled = false;

  public constructor(
    options: CodeExecutionOptions,
    environment: ExecutionEnvironment,
    journal: ExecutionJournal,
    lifetime: ExecutionLifetime,
  ) {
    this.#options = options;
    this.#environment = environment;
    this.#journal = journal;
    this.#lifetime = lifetime;
  }

  public async execute(code: string, header: JournalHeader): Promise<CompletedExecution> {
    const sandbox = new CodemodeSandbox({ memoryLimitBytes: this.#options.memoryLimitBytes });
    try {
      this.#run = sandbox.start(code, this.#runOptions(header));
      const result = await this.#run.result;
      this.#settled = true;
      this.#effects.abort();
      await this.#verification;
      this.#lifetime.check();
      return { result: this.#completed(result), deliveries: this.#deliveries };
    } finally {
      this.#effects.abort();
      await sandbox.close();
    }
  }

  #runOptions(header: JournalHeader): CodemodeRunOptions {
    return {
      startedAt: header.startedAt,
      seed: header.seed,
      tools: this.#environment.tools,
      globals: this.#environment.globals,
      ...(this.#options.store === undefined ? {} : { store: this.#options.store }),
      signal: this.#lifetime.signal,
      timeoutMs: this.#options.timeoutMs,
      onStarted: (fingerprint: string): void => {
        this.#verification = this.#journal.verifyFingerprint(fingerprint);
        this.#queue = this.#verification.catch((error: unknown) => this.#fail(error));
      },
      onCall: (call: CodemodeHostCall): void => this.#enqueue(call),
    };
  }

  #enqueue(call: CodemodeHostCall): void {
    if (call.id !== ++this.#issued || this.#issued > this.#options.maxCalls) {
      this.#lifetime.stop('sandbox', 'Code execution call order or maxCalls limit violated');
      return;
    }
    try {
      this.#options.onIssue?.(call);
    } catch (error) {
      this.#fail(error);
      return;
    }
    // Execute independent safe actors concurrently, but deliver in stable issue order.
    const ready = concurrent(call, this.#environment, this.#options)
      ? this.#verification
      : this.#queue;
    const previous = this.#queue;
    this.#queue = Promise.all([previous, (ready ?? previous).then(() => this.#answer(call))])
      .then(([, delivery]) => {
        if (delivery && !this.#settled) {
          this.#deliver(call, delivery);
        }
      })
      .catch((error: unknown) => {
        if (!this.#settled) {
          this.#fail(error);
        }
      });
  }

  async #answer(call: CodemodeHostCall): Promise<CommittedDelivery | undefined> {
    this.#lifetime.check();
    if (this.#run?.finished) {
      return;
    }
    const policy = this.#environment.policies.get(`${call.target}:${call.name}`);
    if (policy === undefined || this.#verification === undefined) {
      throw new RunInterrupted(
        'sandbox',
        'Unknown host call or missing VM fingerprint; execution refused',
      );
    }
    const delivery = await this.#journal.answer(call, policy, () => this.#executeHost(call));
    this.#lifetime.check();
    this.#unsafeInFlight.delete(call.id);
    return delivery;
  }

  #deliver(call: CodemodeHostCall, delivery: CommittedDelivery): void {
    const { outcome, durationMs } = delivery;
    this.#deliveries.push({ call, outcome, durationMs });
    this.#options.onDelivery?.(call, outcome, durationMs);
    this.#now = Math.max(this.#now, delivery.now);
    this.#run?.deliver(delivery.seq, this.#now, call.id, delivery.outcome);
  }

  async #executeHost(call: CodemodeHostCall): Promise<unknown> {
    this.#checkActive();
    if (this.#environment.policies.get(`${call.target}:${call.name}`) !== 'safe') {
      this.#unsafeInFlight.add(call.id);
    }
    const signal = AbortSignal.any([this.#lifetime.signal, this.#effects.signal]);
    try {
      return await this.#options.execute(call, signal);
    } finally {
      this.#checkActive();
    }
  }

  #checkActive(): void {
    this.#lifetime.check();
    if (this.#effects.signal.aborted) {
      throw new RunInterrupted('aborted', 'Script ended before host call completed');
    }
  }

  #fail(error: unknown): void {
    if (error instanceof RunInterrupted && !error.result.ok) {
      this.#lifetime.stop(error.result.error.kind, error.result.error.message);
    } else {
      this.#lifetime.stop('sandbox', 'Code execution journal failed');
    }
  }

  #completed(result: CodemodeResult): CodemodeResult {
    if (this.#unsafeInFlight.size > 0) {
      throw new RunInterrupted(
        'sandbox',
        'interrupted unsafe call: outcome unknown; await all promises before returning. Automatic retry blocked',
      );
    }
    if (!result.ok && result.error.kind !== 'script') {
      throw new RunInterrupted(result.error.kind, result.error.message);
    }
    if (!result.ok) {
      return { ...result, error: { kind: 'script', message: result.error.message.slice(0, 1024) } };
    }
    return result;
  }
}
