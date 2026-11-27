import type { CredentialBarrier, TextContent } from '@zf/ai';
import { redactSensitive } from '@zf/config';
import type {
  RegistryTool,
  ToolExecutionHooks,
  ToolMemoFn,
  ToolRegistry,
  ZedflowTool,
} from '@zf/tools';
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
  readonly execute: (input: ToolCallInput, options?: ToolExecuteOptions) => Promise<ToolCallResult>;
}

export interface RegistryToolExecutorOptions {
  readonly registry: ToolRegistry;
  readonly allowlist?: readonly string[];
  readonly credentials?: CredentialBarrier;
}

const isToolAllowed = (
  name: string,
  executorAllowlist: readonly string[] | undefined,
  callAllowlist: readonly string[] | undefined,
): boolean => {
  if (executorAllowlist !== undefined && !executorAllowlist.includes(name)) {
    return false;
  }
  if (callAllowlist !== undefined && !callAllowlist.includes(name)) {
    return false;
  }
  return true;
};

const sanitizePayload = (value: unknown, credentials: CredentialBarrier | undefined): unknown =>
  credentials !== undefined ? credentials.sanitizeForTrace(value) : redactSensitive(value);

const toSafeDetails = (value: unknown, credentials: CredentialBarrier | undefined): unknown => {
  if (value === undefined) {
    return undefined;
  }
  const sanitized = sanitizePayload(value, credentials);
  try {
    assertJsonSerializable(sanitized);
    return sanitized;
  } catch {
    return String(sanitized);
  }
};

const extractContentText = (
  content: readonly { readonly type: string; readonly text?: string }[],
  credentials: CredentialBarrier | undefined,
): string => {
  const joined = content
    .filter(
      (block): block is TextContent => block.type === 'text' && typeof block.text === 'string',
    )
    .map((block) => block.text)
    .join('\n');
  const sanitized = sanitizePayload(joined, credentials);
  return typeof sanitized === 'string' ? sanitized : joined;
};

const formatError = (error: unknown, credentials: CredentialBarrier | undefined): string => {
  const raw = error instanceof Error ? error.message : String(error);
  const sanitized = sanitizePayload(raw, credentials);
  return typeof sanitized === 'string' ? sanitized : raw;
};

const buildFailure = (input: ToolCallInput, error: string, startedAt: number): ToolCallResult => ({
  toolCallId: input.toolCallId,
  name: input.name,
  ok: false,
  outcome: 'failed',
  text: '',
  error,
  durationMs: Math.max(0, Date.now() - startedAt),
});

const isZedflowTool = (tool: RegistryTool): tool is ZedflowTool => 'replay' in tool;

export class RegistryToolExecutor implements ToolExecutor {
  readonly #registry: ToolRegistry;
  readonly #allowlist: readonly string[] | undefined;
  readonly #credentials: CredentialBarrier | undefined;

  public constructor(options: RegistryToolExecutorOptions) {
    this.#registry = options.registry;
    this.#allowlist = options.allowlist !== undefined ? [...options.allowlist] : undefined;
    this.#credentials = options.credentials;
  }

  public async execute(
    input: ToolCallInput,
    options?: ToolExecuteOptions,
  ): Promise<ToolCallResult> {
    assertJsonSerializable(input, 'toolCall.input');
    const startedAt = Date.now();
    if (!isToolAllowed(input.name, this.#allowlist, input.allowlist)) {
      return buildFailure(input, `Tool "${input.name}" is not permitted by allowlist`, startedAt);
    }
    const tool = this.#registry.get(input.name);
    if (tool === undefined) {
      return buildFailure(input, `Unknown tool "${input.name}"`, startedAt);
    }
    try {
      const result = await this.#runTool(tool, input, options);
      assertJsonSerializable(result, 'toolCall.result');
      return result;
    } catch (error: unknown) {
      return buildFailure(input, formatError(error, this.#credentials), startedAt);
    }
  }

  #toHooks(options: ToolExecuteOptions | undefined): ToolExecutionHooks {
    return {
      ...(options?.idempotencyKey !== undefined ? { idempotencyKey: options.idempotencyKey } : {}),
      ...(options?.memo !== undefined ? { memo: options.memo } : {}),
      ...(options?.onOutput !== undefined ? { onOutput: options.onOutput } : {}),
    };
  }

  async #runTool(
    tool: RegistryTool,
    input: ToolCallInput,
    options?: ToolExecuteOptions,
  ): Promise<ToolCallResult> {
    const startedAt = Date.now();
    const raw = isZedflowTool(tool)
      ? await tool.execute(
          input.toolCallId,
          input.arguments,
          options?.signal,
          this.#toHooks(options),
        )
      : await tool.execute(input.toolCallId, input.arguments as never, options?.signal);
    const text = extractContentText(raw.content, this.#credentials);
    const details = toSafeDetails(raw.details, this.#credentials);
    const isError = 'isError' in raw && raw.isError === true;
    return this.#formatResult(input, { text, details, isError, startedAt });
  }

  #formatResult(
    input: ToolCallInput,
    data: {
      readonly text: string;
      readonly details: unknown;
      readonly isError: boolean;
      readonly startedAt: number;
    },
  ): ToolCallResult {
    const errorMessage = data.text.length > 0 ? data.text : `Tool "${input.name}" failed`;
    return {
      toolCallId: input.toolCallId,
      name: input.name,
      ok: !data.isError,
      outcome: data.isError ? 'failed' : 'completed',
      text: data.text,
      ...(data.details !== undefined ? { details: data.details } : {}),
      ...(data.isError ? { error: errorMessage } : {}),
      durationMs: Math.max(0, Date.now() - data.startedAt),
    };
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
