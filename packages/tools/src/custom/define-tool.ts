import type { TextContent } from '@earendil-works/pi-ai';
import { parseWithSchema, toolNameSchema } from '@zf/config';
import { z, type ZodType } from 'zod';

export interface ToolRunContext {
  readonly toolCallId: string;
  readonly signal?: AbortSignal;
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
  readonly tags: readonly string[];
  readonly execute: (
    toolCallId: string,
    params: unknown,
    signal?: AbortSignal,
  ) => Promise<ZedflowToolResult<TOutput>>;
}

export interface DefineToolInput<TInput, TOutput> {
  readonly name: string;
  readonly description: string;
  readonly schema: ZodType<TInput>;
  readonly readOnly?: boolean;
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

const buildToolResult = <TOutput>(output: TOutput): ZedflowToolResult<TOutput> => {
  const content: TextContent[] = [{ type: 'text', text: formatOutputText(output) }];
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
  ): Promise<ZedflowToolResult<TOutput>> => {
    const parsed = parseWithSchema(input.schema, params);
    const context: ToolRunContext = signal !== undefined ? { toolCallId, signal } : { toolCallId };
    const output = await input.run(parsed, context);
    return buildToolResult(output);
  };
  return {
    name,
    label: input.label ?? name,
    description,
    schema: input.schema,
    parameters,
    readOnly: input.readOnly ?? false,
    tags: [...(input.tags ?? [])],
    execute,
  };
};
