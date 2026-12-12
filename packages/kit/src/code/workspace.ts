import type { CodeWorkspace } from './archive.ts';
import type { CodeCommand } from './command.ts';
import { migrate } from './migration.ts';
import { canonical, isAsset, isScript, isTest, scriptPath } from './paths.ts';
import { selectFiles, checkSize } from './storage.ts';

export { parseCommand, codemodeSpec, type CodeCommand } from './command.ts';
export type Status = 'draft' | 'invalid' | 'ready' | 'completed' | 'failed' | 'interrupted';
export interface WorkspaceState {
  readonly serial: number;
  readonly step: number;
  readonly version: number;
  readonly status: Status;
  readonly legacyRoot?: string;
  readonly tests?: { readonly passed: number; readonly failed: number; readonly file?: string };
}
export interface Project extends CodeWorkspace {
  readonly state: WorkspaceState;
}
const empty: Project = {
  entry: 'main.ts',
  snippet: false,
  files: {},
  store: {},
  state: { serial: 0, version: 0, step: 0, status: 'draft' },
};

// A legacy root-level module and the main.ts input alias are mounted into the controlled tree.
const mount = (entries: CodeWorkspace['files'], entry: string): Record<string, string> => {
  const files: Record<string, string> = {};
  for (const [key, value] of Object.entries(entries)) {
    const path = canonical(key, entry);
    if (Object.hasOwn(files, path)) {
      throw new Error(`Duplicate path: ${path}`);
    }
    files[path] = value;
  }
  return files;
};
export const openProject = (current?: CodeWorkspace): Project => {
  if (!current) {
    return empty;
  }
  const { entry, snippet, files, store, state } = current;
  if (state) {
    return { entry, snippet, files, store, state };
  }
  return migrate(current);
};
const newScript = (current: Project, command: CodeCommand): Project => {
  const serial = current.state.serial + 1;
  const entry = scriptPath(serial, command.name);
  const files = { ...current.files };
  delete files[current.entry];
  files[entry] = command.source ?? command.files?.['main.ts'] ?? '';
  return {
    entry,
    files,
    snippet: command.source !== undefined,
    store: current.store,
    state: {
      step: current.state.step,
      serial,
      version: 1,
      status: 'draft',
      ...(current.state.tests ? { tests: current.state.tests } : {}),
    },
  };
};
const start = (current: Project, command: CodeCommand): Project => {
  if (command.entry && command.entry !== 'main.ts' && command.entry !== current.entry) {
    throw new Error('Use main.ts for new scripts or restore a historical entry');
  }
  if (command.source !== undefined || command.files?.['main.ts'] !== undefined) {
    return newScript(current, command);
  }
  if (command.name) {
    throw new Error('name requires source or main.ts');
  }
  return current;
};
const applyEdit = (
  files: Record<string, string>,
  path: string,
  edit: { before: string; after: string },
): void => {
  const source = files[path];
  if (source === undefined && isScript(path)) {
    throw new Error(`Restore ${path} before editing it`);
  }
  if (
    source === undefined ||
    !source.includes(edit.before) ||
    source.indexOf(edit.before) !== source.lastIndexOf(edit.before)
  ) {
    throw new Error(`Expected exactly one match in ${path}; read the file first`);
  }
  files[path] = source.replace(edit.before, () => edit.after);
};
export const updateWorkspace = (
  current: CodeWorkspace | undefined,
  command: CodeCommand,
): Project => {
  const prior = openProject(command.reset ? undefined : current);
  const base = start(prior, command);
  const files = { ...base.files, ...mount(command.files ?? {}, base.entry) };
  for (const path of command.remove ?? []) {
    if (path === 'main.ts') {
      throw new Error('Start a new script instead of deleting the entry');
    }
    delete files[canonical(path, base.entry)];
  }
  for (const edit of command.edits ?? []) {
    applyEdit(files, canonical(edit.file, base.entry), edit);
  }
  const next = withChanges(base, files, prior === base);
  checkSize(next, prior);
  return next;
};
export const withChanges = (base: Project, files: Project['files'], bump: boolean): Project => {
  const changed = [...new Set([...Object.keys(files), ...Object.keys(base.files)])].filter(
    (k) => base.files[k] !== files[k],
  );
  if (!changed.length) {
    return base;
  }
  const { serial, step, status, version } = base.state;
  const code = changed.some((k) => !isAsset(k) && !isTest(k));
  const tests = changed.every(isScript) ? base.state.tests : undefined;
  const state = {
    serial,
    step,
    version: version + Number(code && bump && version > 0),
    ...(base.state.legacyRoot ? { legacyRoot: base.state.legacyRoot } : {}),
    status: code ? ('draft' as const) : status,
    ...(tests ? { tests } : {}),
  };
  return { ...base, files, state };
};
export const restoreProject = (current: Project, snapshot: Project, version: number): Project => {
  const { serial, step } = current.state;
  const files = { ...selectFiles(snapshot.files, 'code'), ...selectFiles(current.files, 'assets') };
  const project: Project = {
    ...snapshot,
    files,
    store: current.store,
    state: {
      serial,
      step,
      version,
      status: 'draft',
      ...(snapshot.state.legacyRoot ? { legacyRoot: snapshot.state.legacyRoot } : {}),
    },
  };
  checkSize(project, current);
  return project;
};
