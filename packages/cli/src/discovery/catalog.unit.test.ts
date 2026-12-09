import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { MachineCatalog } from './catalog.ts';

const dirs: string[] = [];
const makeWorkspace = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-catalog-'));
  dirs.push(root);
  const paths = new ScopePaths({ cwd: join(root, 'project'), globalDir: join(root, 'global') });
  await mkdir(paths.cwd, { recursive: true });
  await mkdir(paths.globalDir, { recursive: true });
  return paths;
};
const configSource = (description: string): string => `
import { defineMachinePackage } from '@zf/kit';
import { createMachine } from 'xstate';
export default { machines: { agent: defineMachinePackage({ id: 'agent', description: '${description}',
  createLogic: () => createMachine({ id: 'agent', initial: 'idle', states: { idle: {} } }) }) } };`;

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('MachineCatalog', () => {
  test('resolves builtins and explicit registrations with project > global > builtin precedence', async () => {
    const paths = await makeWorkspace();
    const catalog = new MachineCatalog(paths);
    expect(await catalog.get('agent')).toMatchObject({ scope: 'builtin' });
    await writeFile(paths.configFile('global'), configSource('Global'));
    expect(await catalog.get('agent')).toMatchObject({ scope: 'global', description: 'Global' });
    await writeFile(paths.configFile('project'), configSource('Project'));
    expect(await catalog.get('agent')).toMatchObject({ scope: 'project', description: 'Project' });
    expect(await catalog.get('missing')).toBeUndefined();
    expect(await catalog.list()).toHaveLength(1);
  });

  test.each(['', '   '])(
    'uses the filename for direct-path machines with blank id %j',
    async (id) => {
      const paths = await makeWorkspace();
      const file = join(paths.cwd, 'unnamed.ts');
      await writeFile(
        file,
        `import { createMachine } from 'xstate';
export default createMachine({ id: ${JSON.stringify(id)}, initial: 'idle', states: { idle: {} } });`,
      );
      expect(await new MachineCatalog(paths).get('./unnamed.ts')).toMatchObject({
        id: 'unnamed',
        entryPath: file,
      });
    },
  );

  test('resolves relative and absolute TS paths without scanning directories or JSON manifests', async () => {
    const paths = await makeWorkspace();
    const file = join(paths.cwd, 'flow.ts');
    await writeFile(
      file,
      `import { createMachine } from 'xstate';
export default createMachine({ id: 'direct', initial: 'idle', states: { idle: {} } });`,
    );
    await mkdir(join(paths.projectDir, 'machines', 'ignored'), { recursive: true });
    await writeFile(join(paths.projectDir, 'machines', 'ignored', 'machine.zf.json'), '{}');
    const catalog = new MachineCatalog(paths);
    expect(await catalog.get('./flow.ts')).toMatchObject({ id: 'direct', entryPath: file });
    expect(await catalog.get(file)).toMatchObject({
      id: 'direct',
    });
    expect((await catalog.get(file))?.fingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect((await catalog.list()).map((entry) => entry.id)).toEqual(['agent']);
    await writeFile(file, 'export default {};');
    await expect(catalog.get(file)).rejects.toThrow(/must be an XState machine/);
  });
});
