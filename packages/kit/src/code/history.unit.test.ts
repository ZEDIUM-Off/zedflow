import { expect, test } from 'vite-plus/test';
import { CodeArchive } from './archive.ts';
import { WorkspaceHistory } from './history.ts';
import { openProject, updateWorkspace } from './workspace.ts';

test('keeps list parseable for large key sets and provides the full manifest for reading in chunks', () => {
  const files = Object.fromEntries(
    Array.from({ length: 220 }, (_, i) => [`data/${'y'.repeat(150)}-${i}.txt`, 'a']),
  );
  const project = updateWorkspace(undefined, { files });
  const history = new WorkspaceHistory(new CodeArchive(), undefined);
  const list = history.list(project);
  expect(list.length).toBeLessThan(32000);
  expect(JSON.parse(list)).toMatchObject({ truncated: true, fileCount: 220 });
  const archive = history.read(project, { file: '.zf/manifest.json' });
  expect(JSON.parse(archive)).toMatchObject({ files: Object.keys(files).sort() });
});
test('pages past the active capacity without accumulating historical scripts or reusing identifiers', () => {
  const archive = new CodeArchive();
  let head: string | undefined;
  let project = openProject();
  for (let step = 1; step <= 70; step++) {
    const next = updateWorkspace(project, { source: `return ${step}` });
    project = { ...next, state: { ...next.state, step } };
    head = archive.save(project, {
      ok: true,
      action: 'save',
      toolCallId: String(step),
      text: '',
      calls: [],
      ...(head ? { parent: head } : {}),
    });
  }
  const history = new WorkspaceHistory(archive, head);
  expect(Object.keys(project.files)).toEqual(['scripts/070-script.ts']);
  expect(JSON.parse(history.list(project))).toMatchObject({
    scriptCount: 70,
  });
  expect(JSON.parse(history.list(project))).toHaveProperty('scripts.length', 50);
  expect(JSON.parse(history.history({ before: 3 }, project))).toMatchObject([
    { step: 2 },
    { step: 1 },
  ]);
  expect(history.read(project, { file: 'scripts/001-script.ts' })).toBe('return 1');
});
