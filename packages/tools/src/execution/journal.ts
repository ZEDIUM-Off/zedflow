import { randomBytes, randomUUID } from 'node:crypto';
import type { CodemodeHostCall, CodemodeOutcome } from '@earendil-works/pi-codemode';
import type { ToolMemoFn } from '../custom/define-tool.ts';
import { digest } from './environment.ts';
import type { ExecutionLifetime } from './lifetime.ts';
import { RunInterrupted } from './interruption.ts';
import { SafeExecutionError } from './safe-execution-error.ts';

export interface JournalHeader {
  readonly hash: string;
  readonly startedAt: number;
  readonly seed: number;
}

export interface CommittedDelivery {
  readonly seq: number;
  readonly durationMs: number;
  readonly now: number;
  readonly outcome: CodemodeOutcome;
}

/** Keys are scoped by the caller's tool-call memo. A started marker is never overwritten. */
export class ExecutionJournal {
  readonly #memo: ToolMemoFn;
  readonly #lifetime: ExecutionLifetime;
  readonly #attempt = randomUUID();

  public constructor(memo: ToolMemoFn, lifetime: ExecutionLifetime) {
    this.#memo = memo;
    this.#lifetime = lifetime;
  }

  public async initialize(hash: string): Promise<JournalHeader> {
    const header = await this.#memo('codeExecution:v1:environment', () => ({
      hash,
      startedAt: Date.now(),
      seed: randomBytes(4).readUInt32LE(),
    }));
    if (header.hash !== hash) {
      throw new RunInterrupted(
        'sandbox',
        'Code execution program or environment changed; replay refused',
      );
    }
    this.#lifetime.check();
    return header;
  }

  public async verifyFingerprint(fingerprint: string): Promise<void> {
    const stored = await this.#memo('codeExecution:v1:vm', fingerprint);
    if (stored !== fingerprint) {
      throw new RunInterrupted('sandbox', 'Code execution VM fingerprint changed; replay refused');
    }
    this.#lifetime.check();
  }

  public async answer(
    call: CodemodeHostCall,
    policy: 'safe' | 'unsafe',
    execute: () => Promise<unknown>,
  ): Promise<CommittedDelivery> {
    this.#lifetime.check();
    const key = `codeExecution:v1:call:${call.id}`;
    await this.#verifyCall(key, call, policy);
    return this.#memo(`${key}:committed`, async () => {
      const started = await this.#memo(`${key}:started`, this.#attempt);
      this.#lifetime.check();
      if (started !== this.#attempt && policy !== 'safe') {
        throw new RunInterrupted(
          'sandbox',
          `interrupted unsafe call ${call.id}: outcome unknown; automatic retry blocked`,
        );
      }
      const begin = performance.now();
      const outcome = await this.#execute(execute);
      this.#lifetime.check();
      return {
        seq: call.id,
        now: Date.now(),
        durationMs: Math.round(performance.now() - begin),
        outcome,
      };
    });
  }

  async #verifyCall(key: string, call: CodemodeHostCall, policy: 'safe' | 'unsafe'): Promise<void> {
    const identity = digest({ call, policy });
    const stored = await this.#memo(`${key}:identity`, identity);
    if (identity !== stored) {
      throw new RunInterrupted(
        'sandbox',
        'Code execution call arguments or order changed; replay refused',
      );
    }
    this.#lifetime.check();
  }

  async #execute(execute: () => Promise<unknown>): Promise<CodemodeOutcome> {
    try {
      const value = await execute();
      // Match the bridge's JSON boundary before committing; never persist live host objects.
      const json = JSON.stringify({ value });
      const copy = JSON.parse(json) as { value?: unknown };
      return { ok: true, value: copy.value };
    } catch (error) {
      if (error instanceof RunInterrupted) {
        throw error;
      }
      // Host exceptions can contain credentials. Only the bounded classification enters the VM.
      return {
        ok: false,
        message:
          error instanceof SafeExecutionError ? error.message.slice(0, 1024) : 'Host call failed',
      };
    }
  }
}
