import { parseWithSchema, toolNameSchema, toolReplayPolicySchema } from '@zf/config';
import { z, type ZodType } from 'zod';
import type { JsonSchemaObject } from '../schema/type-to-json-schema.ts';
import { validateJsonSchema } from './json-schema-validate.ts';

export type ToolReplayPolicy = 'safe' | 'unsafe';
export type ToolMemoFn = <T>(key: string, valueOrFn: T | (() => Promise<T> | T)) => Promise<T>;

export interface ToolRunContext {
  readonly toolCallId: string;
  readonly idempotencyKey: string;
  readonly signal?: AbortSignal;
  readonly memo: ToolMemoFn;
  readonly output: (chunk: string) => void;
}

export interface ZedflowToolResult<TOutput = unknown> {
  readonly output: TOutput;
  readonly text: string;
}

export interface ZedflowTool<TInput = unknown, TOutput = unknown> {
  readonly name: string;
  readonly description: string;
  readonly replay: ToolReplayPolicy;
  readonly inputSchema: JsonSchemaObject;
  readonly outputSchema: JsonSchemaObject;
  readonly validateInput: (input: unknown) => TInput;
  readonly format: (output: unknown) => string;
  readonly execute: (input: unknown, ctx: ToolRunContext) => Promise<ZedflowToolResult<TOutput>>;
}

export interface DefineToolInput<TInput, TOutput> {
  readonly name: string;
  readonly description: string;
  readonly replay: ToolReplayPolicy;
  readonly input?: ZodType<TInput>;
  readonly output?: ZodType<TOutput>;
  readonly format?: (output: TOutput) => string;
  readonly run: (input: TInput, ctx: ToolRunContext) => TOutput | Promise<TOutput>;
  /** Injected by the compile/load-time schema transform. */
  readonly __compiledInputSchema?: JsonSchemaObject;
  /** Injected by the compile/load-time schema transform. */
  readonly __compiledOutputSchema?: JsonSchemaObject;
}

const resolveSchema = <T>(
  schema: ZodType<T> | undefined,
  compiled: JsonSchemaObject | undefined,
  io: 'input' | 'output',
): JsonSchemaObject => {
  if (schema === undefined && compiled === undefined) {
    throw new Error(
      'Missing tool schema: enable zedflowToolSchemaPlugin / TsModuleLoader or provide Zod input and output overrides.',
    );
  }
  return JSON.parse(
    JSON.stringify(schema === undefined ? compiled : z.toJSONSchema(schema, { io })),
  ) as JsonSchemaObject;
};

const parseValue = <T>(
  schema: ZodType<T> | undefined,
  compiled: JsonSchemaObject,
  value: unknown,
): T => {
  if (schema !== undefined) {
    return parseWithSchema(schema, value);
  }
  validateJsonSchema(compiled, value);
  return value as T;
};

const formatOutput = (output: unknown): string =>
  typeof output === 'string' ? output : (JSON.stringify(output) ?? '');

export const defineTool = <TInput, TOutput>(
  input: DefineToolInput<TInput, TOutput>,
): ZedflowTool<TInput, TOutput> => {
  const name = parseWithSchema(toolNameSchema, input.name);
  const description = parseWithSchema(z.string().trim().min(1), input.description);
  const replay = parseWithSchema(toolReplayPolicySchema, input.replay);
  const inputSchema = resolveSchema(input.input, input.__compiledInputSchema, 'input');
  const outputSchema = resolveSchema(input.output, input.__compiledOutputSchema, 'output');
  const validateInput = (raw: unknown): TInput => parseValue(input.input, inputSchema, raw);
  const format = (raw: unknown): string => {
    const output = parseValue(input.output, outputSchema, raw);
    return (input.format ?? formatOutput)(output);
  };
  const execute = async (
    raw: unknown,
    ctx: ToolRunContext,
  ): Promise<ZedflowToolResult<TOutput>> => {
    const parsed = validateInput(raw);
    const output = parseValue(input.output, outputSchema, await input.run(parsed, ctx));
    return { output, text: (input.format ?? formatOutput)(output) };
  };
  return { name, description, replay, inputSchema, outputSchema, validateInput, format, execute };
};
