import { compileCode, formatSource, runCode, type CodemodeResult } from '@zf/tools';
import type { CodeWorkspace } from './archive.ts';
import { dispatch, observe, reserve } from './dispatch.ts';
import { environment, type Environment } from './environment.ts';
import { runtimeSource } from './runtime.ts';
import type { CodeContext } from './types.ts';
import type { CodeCommand } from './workspace.ts';

export interface Report {
  readonly ok: boolean;
  readonly text: string;
  readonly workspace?: CodeWorkspace;
  readonly output?: unknown;
}
const render = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? '');

const report = (result: CodemodeResult, workspace: CodeWorkspace): Report => {
  const lines = result.output.map((item) =>
    item.type === 'text' ? item.text : `Image: ${item.mimeType}`,
  );
  if (!result.ok) {
    return { ok: false, text: [result.error.message, ...lines].join('\n') };
  }
  const store = { ...workspace.store, ...result.storeWrites.set };
  for (const key of result.storeWrites.delete) {
    delete store[key];
  }
  if (Buffer.byteLength(JSON.stringify(store)) > 4 * 1024 * 1024) {
    return {
      ok: false,
      text: 'Store exceeds 4 MiB. Changes discarded; host effects may already have run.',
    };
  }
  const text = [...lines, render(result.value)].join('\n').trimEnd();
  return {
    ok: true,
    text,
    workspace: { ...workspace, store },
    ...(result.value === undefined ? {} : { output: result.value }),
  };
};

const execute = async (
  ctx: CodeContext,
  env: Environment,
  workspace: CodeWorkspace,
  code: string,
): Promise<Report> => {
  const { options, signal, memo } = ctx;
  const result = await runCode(runtimeSource() + code, {
    tools: env.tools,
    globals: env.globals,
    signal,
    memo,
    store: workspace.store,
    timeoutMs: options.timeoutMs ?? 60_000,
    memoryLimitBytes: options.memoryLimitBytes ?? 64 * 1024 * 1024,
    maxCalls: options.maxCalls ?? 100,
    policy: env.policy,
    execute: dispatch(ctx, env),
    onIssue: reserve(ctx),
    onDelivery: observe(ctx),
    concurrent: (name) => name.startsWith('__kit_'),
  });
  return report(result, workspace);
};

const fileAction = (workspace: CodeWorkspace, command: CodeCommand): Report => {
  const file = command.file ?? workspace.entry;
  const source = workspace.files[file];
  if (source === undefined) {
    throw new Error(`Unknown file: ${file}`);
  }
  if (command.action === 'read') {
    const line = (command.line ?? 1) - 1;
    const column = (command.column ?? 1) - 1;
    return { ok: true, text: source.split('\n').slice(line).join('\n').slice(column) };
  }
  const text = formatSource(source);
  return {
    ok: true,
    text,
    workspace: { ...workspace, files: { ...workspace.files, [file]: text } },
  };
};

export const runProgram = async (
  ctx: CodeContext,
  workspace: CodeWorkspace,
  command: CodeCommand,
): Promise<Report> => {
  if (command.action === 'list') {
    return {
      ok: true,
      text: render({
        entry: workspace.entry,
        files: Object.keys(workspace.files),
        keys: Object.keys(workspace.store),
      }),
    };
  }
  if (command.action === 'read' || command.action === 'format') {
    return fileAction(workspace, command);
  }
  const env = environment(ctx);
  if (command.action === 'api') {
    return { ok: true, text: env.describe(command.query ?? '') };
  }
  return compile(ctx, env, workspace, command);
};
const verification = new Set<CodeCommand['action']>(['check', 'lint']);
const compile = async (
  ctx: CodeContext,
  env: Environment,
  workspace: CodeWorkspace,
  command: CodeCommand,
): Promise<Report> => {
  const program = compileCode({
    ...workspace,
    ...env.declarations,
    lint: command.action === 'lint',
  });
  if (command.action === 'inspect') {
    return {
      ok: true,
      text: program.inspect({
        file: command.file ?? workspace.entry,
        line: command.line ?? 1,
        column: command.column ?? 1,
        kind: command.kind ?? 'type',
      }),
    };
  }
  if (program.code === undefined) {
    return { ok: false, text: program.diagnostics.join('\n') };
  }
  if (verification.has(command.action)) {
    return { ok: true, text: 'TypeScript: no errors.' };
  }
  return execute(ctx, env, workspace, program.code);
};
