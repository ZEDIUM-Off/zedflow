import { assetPath, scriptPath, sourcePath } from './paths.ts';
import type { CodeWorkspace } from './archive.ts';
import type { Project } from './workspace.ts';

// The last unnumbered workspace is the first local step. Older raw revisions
// remain available to the host through the original trace.parent links.
export const legacyHead = (
  snapshot: Pick<CodeWorkspace, 'entry' | 'files'>,
): Pick<Project, 'state' | 'entry'> => {
  const active = Object.hasOwn(snapshot.files, snapshot.entry);
  const legacyRoot = 'lib/' + snapshot.entry.slice(0, snapshot.entry.lastIndexOf('/') + 1);
  return {
    entry: active ? scriptPath(1) : 'main.ts',
    state: {
      serial: Number(active),
      version: Number(active),
      status: 'draft',
      step: 1,
      ...(active ? { legacyRoot } : {}),
    },
  };
};
export const migrate = (current: CodeWorkspace): Project => {
  const { entry, state } = legacyHead(current);
  const files: Record<string, string> = {};
  const store = { ...current.store };
  // Keep the relative layout of every dependency, even names that now denote
  // tests or scripts. Legacy files must not silently escape strict validation.
  for (const [key, value] of Object.entries(current.files)) {
    files[key === current.entry ? entry : sourcePath.parse(`lib/${key}`)] = value;
  }
  for (const [key, value] of Object.entries(store)) {
    if (assetPath.safeParse(key).success) {
      files[key] = typeof value === 'string' ? value : JSON.stringify(value);
      delete store[key];
    }
  }
  return { entry, state, files, snippet: current.snippet, store };
};
