import type { CodemodeHostCall, CodemodeOutcome, CodemodeTool } from '@earendil-works/pi-codemode';
import type { ToolMemoFn } from '../custom/define-tool.ts';

export interface CodeExecutionOptions {
  readonly tools: readonly CodemodeTool[];
  readonly globals: readonly CodemodeTool[];
  readonly store?: Readonly<Record<string, unknown>>;
  /** Reserve resources in issue order, even when an existing per-call memo will supply the answer. */
  readonly onIssue?: (call: CodemodeHostCall) => void;
  readonly onDelivery?: (
    call: CodemodeHostCall,
    outcome: CodemodeOutcome,
    durationMs: number,
  ) => void;
  readonly concurrent?: (name: string) => boolean;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  readonly memoryLimitBytes: number;
  readonly maxCalls: number;
  readonly memo: ToolMemoFn;
  readonly policy: (name: string) => 'safe' | 'unsafe';
  readonly execute: (call: CodemodeHostCall, signal: AbortSignal) => Promise<unknown>;
}

export const validateLimits = (options: CodeExecutionOptions): void => {
  if (
    !Number.isSafeInteger(options.timeoutMs) ||
    options.timeoutMs < 1 ||
    options.timeoutMs > 2147483647
  ) {
    throw new Error('Invalid timeoutMs');
  }
  if (!Number.isSafeInteger(options.memoryLimitBytes) || options.memoryLimitBytes < 1) {
    throw new Error('Invalid memoryLimitBytes');
  }
  if (!Number.isSafeInteger(options.maxCalls) || options.maxCalls < 0) {
    throw new Error('Invalid maxCalls');
  }
};
