import type { TextContent } from '@earendil-works/pi-ai';
import { parseWithSchema, toolNameSchema } from '@zf/config';
import { z, type ZodType } from 'zod';

export type ToolReplayPolicy = 'safe' | 'unsafe';

export type ToolMemoFn = <T>(key: string, valueOrFn: T | (() => Promise<T> | T)) => Promise<T>;

export interface ToolExecutionHooks {
  readonly idempotencyKey?: string;
  readonly memo?: ToolMemoFn;
  readonly onOutput?: (chunk: string) => void;
}

export interface ToolRunContext {
  readonly toolCallId: string;
  readonly idempotencyKey: string;
  readonly signal?: AbortSignal;
  readonly memo: ToolMemoFn;
  readonly output: (chunk: string) => void;
}

export interface ZedflowToolResult<TOutput = unknown> {
  readonly content: TextContent[];
  readonly details: TOutput;
  readonly structuredContent?: TOutput;
}

export interface ZedflowTool<TInput = unknown, TOutput = unknown> {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly schema: ZodType<TInput>;
  readonly parameters: Record<string, unknown>;
  readonly readOnly: boolean;
  readonly replay: ToolReplayPolicy;
  readonly tags: readonly string[];
  readonly execute: (
    toolCallId: string,
    params: unknown,
    signal?: AbortSignal,
    hooks?: ToolExecutionHooks,
  ) => Promise<ZedflowToolResult<TOutput>>;
}

export interface DefineToolInput<TInput, TOutput> {
  readonly name: string;
  readonly description: string;
  readonly schema: ZodType<TInput>;
  readonly readOnly?: boolean;
  readonly replay?: ToolReplayPolicy;
  readonly tags?: readonly string[];
  readonly label?: string;
  readonly run: (input: TInput, context: ToolRunContext) => Promise<TOutput> | TOutput;
}

const descriptionSchema = z.string().trim().min(1, 'Tool description must not be empty');

const formatOutputText = (output: unknown): string => {
  if (typeof output === 'string') {
    return output;
  }
  if (output === undefined) {
    return '';
  }
  return JSON.stringify(output, null, 2);
};

const toJsonSchemaRecord = <TInput>(schema: ZodType<TInput>): Record<string, unknown> => ({
  ...z.toJSONSchema(schema),
});

const isMemoFactory = <T>(
  valueOrFn: T | (() => Promise<T> | T),
): valueOrFn is () => Promise<T> | T => typeof valueOrFn === 'function';

const createStandaloneMemo = (): ToolMemoFn => {
  const store = new Map<string, unknown>();
  return async <T>(key: string, valueOrFn: T | (() => Promise<T> | T)): Promise<T> => {
    if (store.has(key)) {
      return store.get(key) as T;
    }
    const value = isMemoFactory(valueOrFn) ? await valueOrFn() : valueOrFn;
    store.set(key, value);
    return value;
  };
};

const createRunContext = (
  toolCallId: string,
  chunks: string[],
  signal?: AbortSignal,
  hooks?: ToolExecutionHooks,
): ToolRunContext => {
  const idempotencyKey = hooks?.idempotencyKey ?? toolCallId;
  const memo = hooks?.memo ?? createStandaloneMemo();
  const output = (chunk: string): void => {
    chunks.push(chunk);
    hooks?.onOutput?.(chunk);
  };
  return signal !== undefined
    ? { toolCallId, idempotencyKey, signal, memo, output }
    : { toolCallId, idempotencyKey, memo, output };
};

const buildToolResult = <TOutput>(
  output: TOutput,
  outputChunks: readonly string[],
): ZedflowToolResult<TOutput> => {
  const text =
    output === undefined && outputChunks.length > 0
      ? outputChunks.join('')
      : formatOutputText(output);
  const content: TextContent[] = [{ type: 'text', text }];
  if (output === undefined) {
    return { content, details: output };
  }
  return { content, details: output, structuredContent: output };
};

export const defineTool = <TInput, TOutput>(
  input: DefineToolInput<TInput, TOutput>,
): ZedflowTool<TInput, TOutput> => {
  const name = parseWithSchema(toolNameSchema, input.name);
  const description = parseWithSchema(descriptionSchema, input.description);
  const parameters = toJsonSchemaRecord(input.schema);
  const execute = async (
    toolCallId: string,
    params: unknown,
    signal?: AbortSignal,
    hooks?: ToolExecutionHooks,
  ): Promise<ZedflowToolResult<TOutput>> => {
    const parsed = parseWithSchema(input.schema, params);
    const chunks: string[] = [];
    const context = createRunContext(toolCallId, chunks, signal, hooks);
    const output = await input.run(parsed, context);
    return buildToolResult(output, chunks);
  };
  return {
    name,
    label: input.label ?? name,
    description,
    schema: input.schema,
    parameters,
    readOnly: input.readOnly ?? false,
    replay: input.replay ?? 'unsafe',
    tags: [...(input.tags ?? [])],
    execute,
  };
};
