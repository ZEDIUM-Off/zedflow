import { encode } from '@toon-format/toon';
import type { CodeArchive, CodeTrace } from './archive.ts';
import type { CodeCommand } from './command.ts';
import { canonical, isScript, metadata } from './paths.ts';
import { openProject, restoreProject, type Project, type WorkspaceState } from './workspace.ts';

interface Snapshot {
  readonly revision: string;
  readonly entry: string;
  readonly state: WorkspaceState;
  readonly trace: CodeTrace;
}
const directories = ['scripts', 'lib', 'machines', 'types', 'tests', 'data', 'artifacts', '.zf'];
const summary = ({ entry, state, trace }: Snapshot): Record<string, unknown> => ({
  step: state.step,
  action: trace.action,
  file: state.version ? entry : null,
  version: state.version,
  status: trace.status,
  ok: trace.ok,
  restoredFrom: trace.restoredFrom,
});
const sections = (step: number): Record<string, string> => ({
  execution: `.zf/executions/${step}.json`,
  diagnostics: `.zf/diagnostics/${step}.json`,
  trace: `.zf/traces/${step}.json`,
});
const contents = (project: Project, file: string): string => {
  const path = canonical(file, project.entry);
  const source = project.files[path];
  if (source === undefined) {
    throw new Error(`Unknown file: ${path}`);
  }
  return source;
};

const inRange = (snapshot: Snapshot, before: number, filter?: string): boolean =>
  snapshot.state.step < before && (!filter || snapshot.entry === filter);

/** Model addresses are local step numbers or script paths, not content hashes. */
export class WorkspaceHistory {
  readonly #archive: CodeArchive;
  readonly #head: string | undefined;
  public constructor(archive: CodeArchive, head: string | undefined) {
    this.#archive = archive;
    this.#head = head;
  }

  public list(project: Project, format: 'list' | 'json' | 'toon' = 'list'): string {
    const { entry, files, store, state } = project;
    const manifest = {
      directories,
      entry: state.version ? entry : null,
      files: Object.keys(files).sort(),
      keys: Object.keys(store).sort(),
      step: state.step,
      scripts: this.#recent(),
      scriptCount: state.serial,
      tests: state.tests,
      metadata: '.zf/manifest.json',
    };
    if (format === 'toon') {
      return encode(manifest);
    }
    const text = JSON.stringify(manifest);
    if (format === 'json' || text.length <= 32000) {
      return text;
    }
    return JSON.stringify({
      ...manifest,
      files: manifest.files.slice(0, 40),
      keys: manifest.keys.slice(0, 10),
      fileCount: manifest.files.length,
      keyCount: manifest.keys.length,
      truncated: true,
    });
  }
  #recent(): unknown[] {
    const scripts = new Map<string, unknown>();
    for (const { entry: file, state: item } of this.#archive.lineage(this.#head)) {
      if (item.version && !scripts.has(file)) {
        scripts.set(file, { file, version: item.version, status: item.status, step: item.step });
      }
      if (scripts.size === 50) {
        break;
      }
    }
    return [...scripts.values()];
  }
  public history({ file, before = Infinity, limit = 25 }: CodeCommand, current: Project): string {
    const filter = file === 'main.ts' ? current.entry : file;
    const entries = [];
    for (const snapshot of this.#archive.lineage(this.#head)) {
      if (!inRange(snapshot, before, filter)) {
        continue;
      }
      entries.push({ ...summary(snapshot), ...sections(snapshot.state.step) });
      if (entries.length === limit) {
        break;
      }
    }
    return JSON.stringify(entries);
  }
  public read(current: Project, command: CodeCommand): string {
    const { file = current.entry, step } = command;
    if (metadata.test(file)) {
      return this.#metadata(current, file);
    }
    if (step !== undefined) {
      const project = this.#snapshot(step);
      return contents(project, command.file ?? project.entry);
    }
    if (isScript(file) && file !== current.entry) {
      return contents(this.#snapshot(file), file);
    }
    return contents(current, file);
  }
  public restore(
    current: Project,
    command: CodeCommand,
  ): { workspace: Project; restoredFrom: number } {
    const key = command.step ?? command.file;
    if (!key || (typeof key === 'string' && !isScript(key))) {
      throw new Error('Expected a historical script path or step');
    }
    const saved = this.#snapshot(key);
    const latest = saved.state.version ? this.#find(saved.entry).state.version : 0;
    return {
      workspace: restoreProject(current, saved, latest ? latest + 1 : 0),
      restoredFrom: saved.state.step,
    };
  }
  #metadata(current: Project, path: string): string {
    if (path.startsWith('.zf/manifest.')) {
      return this.list(current, path.endsWith('.toon') ? 'toon' : 'json');
    }
    const step = Number(path.split('/')[2]?.split('.')[0]);
    const snapshot = this.#find(step);
    const trace = snapshot.trace;
    if (path.includes('/traces/')) {
      return JSON.stringify(trace.calls);
    }
    if (path.includes('/diagnostics/')) {
      return JSON.stringify({ step, error: trace.ok ? null : trace.text });
    }
    const { output, outputTruncated } = this.#archive.read(snapshot.revision).trace;
    return JSON.stringify({ ...summary(snapshot), text: trace.text, output, outputTruncated });
  }
  #find(key: number | string): Snapshot {
    for (const item of this.#archive.lineage(this.#head)) {
      if (item.state.step === key || item.entry === key) {
        return item;
      }
    }
    throw new Error(`Unknown workspace step or script: ${key}`);
  }
  #snapshot(key: number | string): Project {
    return openProject(this.#archive.read(this.#find(key).revision));
  }
}
