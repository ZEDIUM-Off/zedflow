import { formatSource } from '@zf/tools';
import { runCompiled } from './execute.ts';
import type { CodeCommand } from './command.ts';
import { compileProject } from './compilation.ts';
import { environment, type Environment } from './environment.ts';
import { canonical, isAsset } from './paths.ts';
import { checkSize } from './storage.ts';
import type { CodeContext } from './types.ts';
import { withChanges, type Project, type Status } from './workspace.ts';

export interface Report {
  readonly ok: boolean;
  readonly text: string;
  readonly workspace?: Project;
  readonly status?: Status;
  readonly output?: unknown;
  readonly restoredFrom?: number;
}
const format = (project: Project, command: CodeCommand, prior: Project): Report => {
  const file = canonical(command.file ?? project.entry, project.entry);
  const source = project.files[file];
  if (source === undefined || isAsset(file)) {
    throw new Error(`Not an active TypeScript file: ${file}`);
  }
  const text = formatSource(source);
  const workspace = withChanges(
    project,
    { ...project.files, [file]: text },
    project.entry === prior.entry && project.state.version === prior.state.version,
  );
  checkSize(workspace, prior);
  return { ok: true, text, workspace };
};
const inspect = (project: Project, command: CodeCommand, env: Environment): Report => {
  const { program } = compileProject(project, env, command);
  return {
    ok: true,
    text: program.inspect({
      file: canonical(command.file ?? project.entry, project.entry),
      line: command.line ?? 1,
      column: command.column ?? 1,
      kind: command.kind ?? 'type',
    }),
  };
};
export const runProgram = async (
  ctx: CodeContext,
  project: Project,
  command: CodeCommand,
  prior: Project,
): Promise<Report> => {
  const { action } = ctx;
  if (action === 'save') {
    return { ok: true, text: 'Workspace saved. No code ran.' };
  }
  if (action === 'format') {
    return format(project, command, prior);
  }
  const env = environment(ctx);
  if (action === 'api') {
    return { ok: true, text: env.describe(command.query ?? '') };
  }
  if (action === 'inspect') {
    return inspect(project, command, env);
  }
  return executeProgram(ctx, project, env, command);
};
const executeProgram = async (
  ctx: CodeContext,
  project: Project,
  env: Environment,
  command: CodeCommand,
): Promise<Report> => {
  const entry = ctx.action === 'test' ? 'tests/' : project.entry;
  ctx.progress('checking', entry);
  const { program, tests } = compileProject(project, env, command);
  if (program.code === undefined) {
    return { ok: false, status: 'invalid', text: program.diagnostics.join('\n') };
  }
  if (ctx.action === 'check' || ctx.action === 'lint') {
    return { ok: true, status: 'ready', text: 'TypeScript: no errors.' };
  }
  ctx.progress('running', entry);
  return runCompiled(ctx, project, env, { code: program.code, ...(tests ? { tests } : {}) });
};
