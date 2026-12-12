import { createHash } from 'node:crypto';
import type { CodemodeTool } from '@earendil-works/pi-codemode';
import type { CodeExecutionOptions } from './options.ts';

export const digest = (value: unknown): string =>
  createHash('sha256')
    .update(
      JSON.stringify([value], (_key, item: unknown) =>
        typeof item === 'object' && item !== null && !Array.isArray(item)
          ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
          : item,
      ),
    )
    .digest('hex');

interface ExecutionDeclaration extends Omit<CodemodeTool, 'execute'> {
  readonly concurrent: boolean;
  readonly policy: 'safe' | 'unsafe';
}

export interface ExecutionEnvironment {
  readonly hash: string;
  readonly tools: ExecutionDeclaration[];
  readonly globals: ExecutionDeclaration[];
  readonly policies: ReadonlyMap<string, 'safe' | 'unsafe'>;
}

const declaration = (tool: CodemodeTool, options: CodeExecutionOptions): ExecutionDeclaration => ({
  name: tool.name,
  ...(tool.description === undefined ? {} : { description: tool.description }),
  ...(tool.inputSchema === undefined ? {} : { inputSchema: tool.inputSchema }),
  ...(tool.outputSchema === undefined ? {} : { outputSchema: tool.outputSchema }),
  ...(tool.spread === undefined ? {} : { spread: tool.spread }),
  ...(tool.signature === undefined ? {} : { signature: tool.signature }),
  concurrent: options.concurrent?.(tool.name) === true,
  policy: options.policy(tool.name) === 'safe' ? ('safe' as const) : ('unsafe' as const),
});

export const executionEnvironment = (
  code: string,
  options: CodeExecutionOptions,
): ExecutionEnvironment => {
  const tools = options.tools.map((tool) => declaration(tool, options));
  const globals = options.globals.map((tool) => declaration(tool, options));
  return {
    hash: digest({
      version: 1,
      code,
      store: options.store,
      tools,
      globals,
      timeoutMs: options.timeoutMs,
      memoryLimitBytes: options.memoryLimitBytes,
      maxCalls: options.maxCalls,
    }),
    tools,
    globals,
    policies: new Map([
      ...tools.map((tool) => [`tool:${tool.name}`, tool.policy] as const),
      ...globals.map((tool) => [`global:${tool.name}`, tool.policy] as const),
    ]),
  };
};
