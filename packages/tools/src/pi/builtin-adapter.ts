import {
  type AgentToolResult,
  createBashTool as piBash,
  createEditTool as piEdit,
  createFindTool as piFind,
  createGrepTool as piGrep,
  createLsTool as piLs,
  createReadTool as piRead,
  createWriteTool as piWrite,
} from '@earendil-works/pi-coding-agent';
import type { ToolRunContext, ZedflowTool } from '../custom/define-tool.ts';
import type { JsonSchemaObject } from '../schema/type-to-json-schema.ts';
import { validateJsonSchema } from '../custom/json-schema-validate.ts';
import { getBuiltinToolReplayPolicy } from './builtin-policy.ts';

interface PiBuiltin<TInput> {
  readonly name: string;
  readonly description: string;
  readonly parameters: object;
  readonly outputSchema?: unknown;
  readonly execute: (
    id: string,
    input: TInput,
    signal?: AbortSignal,
  ) => Promise<AgentToolResult<unknown>>;
}

const textSchema: JsonSchemaObject = { type: 'string' };

const render = (result: AgentToolResult<unknown>): string =>
  result.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('\n');

export const normalizeBuiltin = <TInput>(tool: PiBuiltin<TInput>): ZedflowTool<TInput> => {
  const inputSchema = JSON.parse(JSON.stringify(tool.parameters)) as JsonSchemaObject;
  const validateInput = (input: unknown): TInput => {
    validateJsonSchema(inputSchema, input);
    return input as TInput;
  };
  const outputSchema = JSON.parse(
    JSON.stringify(tool.outputSchema ?? textSchema),
  ) as JsonSchemaObject;
  const format = (output: unknown): string =>
    typeof output === 'string' ? output : JSON.stringify(output);
  return {
    name: tool.name,
    description: tool.description,
    replay: getBuiltinToolReplayPolicy(tool.name),
    inputSchema,
    outputSchema,
    validateInput,
    format,
    execute: async (input: unknown, ctx: ToolRunContext) => {
      const result = await tool.execute(ctx.toolCallId, validateInput(input), ctx.signal);
      const text = render(result);
      const output = tool.outputSchema === undefined ? text : result.structuredContent;
      validateJsonSchema(outputSchema, output);
      return { output, text };
    },
  };
};

export const createReadTool = (cwd: string): ZedflowTool => normalizeBuiltin(piRead(cwd));
export const createBashTool = (cwd: string): ZedflowTool => normalizeBuiltin(piBash(cwd));
export const createEditTool = (cwd: string): ZedflowTool => normalizeBuiltin(piEdit(cwd));
export const createWriteTool = (cwd: string): ZedflowTool => normalizeBuiltin(piWrite(cwd));
export const createGrepTool = (cwd: string): ZedflowTool => normalizeBuiltin(piGrep(cwd));
export const createFindTool = (cwd: string): ZedflowTool => normalizeBuiltin(piFind(cwd));
export const createLsTool = (cwd: string): ZedflowTool => normalizeBuiltin(piLs(cwd));
