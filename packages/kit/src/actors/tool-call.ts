import type { CredentialBarrier } from '@zf/ai';
import { redactSensitive } from '@zf/config';
import type { ToolMemoFn, ToolRunContext, ZedflowTool } from '@zf/tools';
import { type AsyncActorLogic, createAsyncLogic } from 'xstate';
import { assertJsonSerializable, type ToolCallInput, type ToolCallResult } from './types.ts';

export interface ToolCallActorEvent {
  readonly type: 'tool.output';
  readonly toolCallId: string;
  readonly name: string;
  readonly chunk: string;
}

export interface ToolExecuteOptions {
  readonly signal?: AbortSignal;
  readonly idempotencyKey?: string;
  readonly memo?: ToolMemoFn;
  readonly onOutput?: (chunk: string) => void;
}

export interface ToolExecutor {
  readonly tools?: readonly ZedflowTool[];
  readonly execute: (input: ToolCallInput, options?: ToolExecuteOptions) => Promise<ToolCallResult>;
}

export interface DirectToolExecutorOptions {
  readonly tools: readonly ZedflowTool[];
  readonly resolveTools?: (name: string) => ZedflowTool | undefined;
  readonly allowlist?: readonly string[];
  readonly credentials?: CredentialBarrier;
}

const isToolAllowed = (
  name: string,
  executorAllowlist: readonly string[] | undefined,
  callAllowlist: readonly string[] | undefined,
): boolean =>
  (executorAllowlist === undefined || executorAllowlist.includes(name)) &&
  (callAllowlist === undefined || callAllowlist.includes(name));

const sanitizePayload = (value: unknown, credentials: CredentialBarrier | undefined): unknown =>
  credentials !== undefined ? credentials.sanitizeForTrace(value) : redactSensitive(value);

const sanitizeText = (value: string, credentials: CredentialBarrier | undefined): string => {
  const sanitized = sanitizePayload(value, credentials);
  return typeof sanitized === 'string' ? sanitized : value;
};

const directMemo: ToolMemoFn = async <T>(
  key: string,
  valueOrFn: T | (() => Promise<T> | T),
): Promise<T> => {
  void key;
  return typeof valueOrFn === 'function' ? (valueOrFn as () => Promise<T> | T)() : valueOrFn;
};

const buildContext = (
  input: ToolCallInput,
  options: ToolExecuteOptions | undefined,
  credentials: CredentialBarrier | undefined,
): ToolRunContext => ({
  toolCallId: input.toolCallId,
  idempotencyKey: options?.idempotencyKey ?? input.toolCallId,
  ...(options?.signal !== undefined ? { signal: options.signal } : {}),
  memo: options?.memo ?? directMemo,
  output: (chunk) => options?.onOutput?.(sanitizeText(chunk, credentials)),
});

const buildFailure = (input: ToolCallInput, error: string, startedAt: number): ToolCallResult => ({
  toolCallId: input.toolCallId,
  name: input.name,
  ok: false,
  outcome: 'failed',
  text: '',
  error,
  durationMs: Math.max(0, Date.now() - startedAt),
});

export class DirectToolExecutor implements ToolExecutor {
  readonly #tools: ReadonlyMap<string, ZedflowTool>;
  readonly #options: DirectToolExecutorOptions;

  public constructor(options: DirectToolExecutorOptions) {
    this.#tools = new Map(options.tools.map((tool) => [tool.name, tool]));
    this.#options = options;
  }

  public get tools(): readonly ZedflowTool[] {
    return this.#options.tools;
  }

  public async execute(
    input: ToolCallInput,
    options?: ToolExecuteOptions,
  ): Promise<ToolCallResult> {
    assertJsonSerializable(input, 'toolCall.input');
    const startedAt = Date.now();
    try {
      return await this.#executeAllowed(input, options);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return buildFailure(input, sanitizeText(message, this.#options.credentials), startedAt);
    }
  }

  async #executeAllowed(
    input: ToolCallInput,
    options: ToolExecuteOptions | undefined,
  ): Promise<ToolCallResult> {
    if (!isToolAllowed(input.name, this.#options.allowlist, input.allowlist)) {
      throw new Error(`Tool "${input.name}" is not permitted by allowlist`);
    }
    const tool = this.#options.resolveTools?.(input.name) ?? this.#tools.get(input.name);
    if (tool === undefined) {
      throw new Error(`Unknown tool "${input.name}"`);
    }
    const startedAt = Date.now();
    const result = await tool.execute(
      input.arguments,
      buildContext(input, options, this.#options.credentials),
    );
    assertJsonSerializable(result, 'toolCall.output');
    const output = sanitizePayload(result.output, this.#options.credentials);
    const mapped: ToolCallResult = {
      toolCallId: input.toolCallId,
      name: input.name,
      ok: true,
      outcome: 'completed',
      text: sanitizeText(result.text, this.#options.credentials),
      ...(output !== undefined ? { output } : {}),
      durationMs: Math.max(0, Date.now() - startedAt),
    };
    assertJsonSerializable(mapped, 'toolCall.result');
    return mapped;
  }
}

export const createToolCallActor = (
  executor: ToolExecutor,
): AsyncActorLogic<ToolCallResult, ToolCallInput, ToolCallActorEvent> =>
  createAsyncLogic<ToolCallResult, ToolCallInput, ToolCallActorEvent>({
    id: 'toolCall',
    run: async ({ input, self, signal }, enq) => {
      assertJsonSerializable(input, 'toolCall.input');
      const result = await executor.execute(input, {
        signal,
        idempotencyKey: `${self.address}:${input.toolCallId}`,
        memo: async <T>(key: string, valueOrFn: T | (() => Promise<T> | T)): Promise<T> =>
          enq.step(key, () =>
            typeof valueOrFn === 'function' ? (valueOrFn as () => Promise<T> | T)() : valueOrFn,
          ),
        onOutput: (chunk) => {
          enq.emit({ type: 'tool.output', toolCallId: input.toolCallId, name: input.name, chunk });
        },
      });
      assertJsonSerializable(result, 'toolCall.result');
      return result;
    },
  });
