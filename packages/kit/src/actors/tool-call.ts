import type { CredentialBarrier, TextContent } from '@zf/ai';
import { redactSensitive } from '@zf/config';
import type { RegistryTool, ToolRegistry } from '@zf/tools';
import { type AsyncActorLogic, createAsyncLogic } from 'xstate';
import { assertJsonSerializable, type ToolCallInput, type ToolCallResult } from './types.ts';

export interface ToolExecuteOptions {
  readonly signal?: AbortSignal;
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
  text: '',
  error,
  durationMs: Math.max(0, Date.now() - startedAt),
});

const runRegistryTool = async (
  tool: RegistryTool,
  input: ToolCallInput,
  signal: AbortSignal | undefined,
  credentials: CredentialBarrier | undefined,
): Promise<ToolCallResult> => {
  const startedAt = Date.now();
  const raw = await tool.execute(input.toolCallId, input.arguments as never, signal);
  const text = extractContentText(raw.content, credentials);
  const details = toSafeDetails(raw.details, credentials);
  const isError = 'isError' in raw && raw.isError === true;
  return {
    toolCallId: input.toolCallId,
    name: input.name,
    ok: !isError,
    text,
    ...(details !== undefined ? { details } : {}),
    ...(isError ? { error: text.length > 0 ? text : `Tool "${input.name}" failed` } : {}),
    durationMs: Math.max(0, Date.now() - startedAt),
  };
};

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
      const result = await runRegistryTool(tool, input, options?.signal, this.#credentials);
      assertJsonSerializable(result, 'toolCall.result');
      return result;
    } catch (error: unknown) {
      return buildFailure(input, formatError(error, this.#credentials), startedAt);
    }
  }
}

export const createToolCallActor = (
  executor: ToolExecutor,
): AsyncActorLogic<ToolCallResult, ToolCallInput> =>
  createAsyncLogic<ToolCallResult, ToolCallInput>({
    id: 'toolCall',
    run: async ({ input, signal }) => {
      assertJsonSerializable(input, 'toolCall.input');
      const result = await executor.execute(input, { signal });
      assertJsonSerializable(result, 'toolCall.result');
      return result;
    },
  });
