import {
  compileCode,
  formatSource,
  runCode,
  type CodemodeResult,
  type CodemodeCall,
} from '@zf/tools';
import type { CodeWorkspace } from './archive.ts';
import { dispatch } from './dispatch.ts';
import { environment, type Environment } from './environment.ts';
import { runtimeSource } from './runtime.ts';
import type { CodeContext } from './types.ts';
import type { CodeCommand } from './workspace.ts';

export interface Report {
  readonly ok: boolean;
  readonly text: string;
  readonly workspace?: CodeWorkspace;
  readonly calls?: readonly CodemodeCall[];
  readonly output?: unknown;
}
const render = (value: unknown): string =>
  typeof value === 'string' ? value : (JSON.stringify(value) ?? '');

const report = (result: CodemodeResult, workspace: CodeWorkspace): Report => {
  const lines = result.output.map((item) =>
    item.type === 'text' ? item.text : `Image: ${item.mimeType}`,
  );
  const calls = result.calls;
  if (!result.ok) {
    return { ok: false, text: [result.error.message, ...lines].join('\n'), calls };
  }
  const store = { ...workspace.store, ...result.storeWrites.set };
  for (const key of result.storeWrites.delete) {
    delete store[key];
  }
  const text = [...lines, render(result.value)].join('\n').trimEnd();
  return {
    ok: true,
    text,
    calls,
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
    return { ok: true, text: source };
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
  const program = compileCode({ ...workspace, ...env.declarations });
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
  if (program.code === undefined || program.diagnostics.length) {
    return { ok: false, text: program.diagnostics.join('\n') };
  }
  if (command.action === 'check') {
    return { ok: true, text: 'TypeScript: no errors.' };
  }
  return execute(ctx, env, workspace, program.code);
};
