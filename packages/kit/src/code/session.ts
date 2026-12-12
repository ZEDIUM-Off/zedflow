import { redactSensitive } from '@zf/config';
import { archivedOutput, type CodeArchive } from './archive.ts';
import { actionFor, parseCommand, type CodeCommand, type Action } from './command.ts';
import { WorkspaceHistory } from './history.ts';
import { runProgram, type Report } from './program.ts';
import { openProject, updateWorkspace, type Project } from './workspace.ts';
import type { CodeContext } from './types.ts';

export const limitText = (text: string): string =>
  text.length > 32000 ? `${text.slice(0, 32000)}\n[truncated]` : text;
export const failure = (error: unknown): Report => ({
  ok: false,
  status: 'failed',
  text: String(redactSensitive(error instanceof Error ? error.message : String(error))),
});
export class UnreadableRevision extends Error {}

const open = (archive: CodeArchive, head?: string): Project => {
  try {
    return openProject(head ? archive.read(head) : undefined);
  } catch {
    throw new UnreadableRevision(
      'Missing or corrupt code revision. Use reset: true to start a new workspace.',
    );
  }
};
const excerpt = (source: string, { line = 1, column = 1 }: CodeCommand): string => {
  let start = 0;
  for (let n = 1; n < line; n++) {
    start = source.indexOf('\n', start) + 1;
    if (!start) {
      return '';
    }
  }
  return source.slice(start + column - 1);
};
const view = (
  project: Project,
  history: WorkspaceHistory,
  command: CodeCommand,
): Report | undefined => {
  switch (command.action) {
    case 'list':
      return { ok: true, text: history.list(project) };
    case 'history':
      return { ok: true, text: history.history(command, project) };
    case 'read':
      return { ok: true, text: excerpt(history.read(project, command), command) };
    case 'restore': {
      const restored = history.restore(project, command);
      return {
        ...restored,
        ok: true,
        text: `Restored code from step ${restored.restoredFrom}. Current data retained. No code ran.`,
      };
    }
    default:
      return undefined;
  }
};
const checkpoint = (project: Project, report: Report, action: Action): Project => {
  const next = report.workspace ?? project;
  const { state } = next;
  const status = ['test', 'inspect', 'format'].includes(action)
    ? state.status
    : (report.status ?? state.status);
  const tests = action === 'test' && !report.workspace ? undefined : state.tests;
  const updated = {
    serial: state.serial,
    step: state.step + 1,
    version: state.version,
    ...(state.legacyRoot ? { legacyRoot: state.legacyRoot } : {}),
    status,
    ...(tests ? { tests } : {}),
  };
  return { ...next, state: updated };
};
const save = (ctx: CodeContext, project: Project, report: Report, parent?: string): string => {
  const workspace = checkpoint(project, report, ctx.action);
  return ctx.archive.save(workspace, {
    ...(parent ? { parent } : {}),
    ok: report.ok,
    action: ctx.action,
    status: report.status ?? workspace.state.status,
    ...(report.restoredFrom ? { restoredFrom: report.restoredFrom } : {}),
    toolCallId: ctx.input.toolCallId,
    text: limitText(report.text),
    ...archivedOutput(report.output),
    calls: ctx.calls,
  });
};
export const runSession = async (
  base: Omit<CodeContext, 'action'>,
): Promise<Report & { revision?: string }> => {
  const command = parseCommand(base.input.arguments, base.options.skills);
  const ctx = { ...base, action: actionFor(command) };
  const head = command.reset ? undefined : ctx.input.revision;
  const current = open(ctx.archive, head);
  const history = new WorkspaceHistory(ctx.archive, head);
  const project = updateWorkspace(current, command);
  const report =
    view(project, history, command) ??
    (await runProgram(ctx, project, command, current).catch(failure));
  if (
    ['list', 'history', 'read', 'api'].includes(ctx.action) ||
    (ctx.action === 'inspect' && current.state === project.state && !command.reset)
  ) {
    return { ...report, ...(head ? { revision: head } : {}) };
  }
  const revision = save(ctx, project, report, head);
  return { ...report, revision };
};
