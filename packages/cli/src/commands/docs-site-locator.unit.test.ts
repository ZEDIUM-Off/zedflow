import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseDocsRoute, resolveDocsRoute, resolveDocsSiteDir } from './docs-site-locator.ts';

const tempDirs: string[] = [];

const createTempRoot = async (): Promise<string> => {
  await mkdir(join(process.cwd(), '.artifacts/tmp'), { recursive: true });
  const root = await mkdtemp(join(process.cwd(), '.artifacts/tmp', 'zf-site-locator-'));
  tempDirs.push(root);
  return root;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('docs-site-locator', () => {
  test('anchors site discovery on docsDir for packaged docs-site vs source .artifacts/docs/site', async () => {
    const root = await createTempRoot();
    const docsDir = join(root, 'docs');
    await mkdir(join(docsDir, '.vitepress'), { recursive: true });

    await expect(resolveDocsSiteDir(docsDir)).rejects.toThrow('pnpm docs:build');

    const sourceSite = join(root, '.artifacts', 'docs', 'site');
    await mkdir(sourceSite, { recursive: true });
    await writeFile(join(sourceSite, 'index.html'), '<h1>Source</h1>');
    expect(await resolveDocsSiteDir(docsDir)).toBe(await realpath(sourceSite));

    const packagedSite = join(root, 'docs-site');
    await mkdir(packagedSite, { recursive: true });
    await writeFile(join(packagedSite, 'index.html'), '<h1>Packaged</h1>');
    expect(await resolveDocsSiteDir(docsDir)).toBe(await realpath(packagedSite));
  });

  test('rejects symlinked index.html and symlinked packaged or source site roots', async () => {
    const root = await createTempRoot();
    const docsDir = join(root, 'docs');
    const outsideSite = join(root, 'outside-site');
    await mkdir(docsDir, { recursive: true });
    await mkdir(outsideSite, { recursive: true });
    await writeFile(join(outsideSite, 'index.html'), '<h1>Outside</h1>');

    const packagedSite = join(root, 'docs-site');
    await symlink(outsideSite, packagedSite);
    await expect(resolveDocsSiteDir(docsDir)).rejects.toThrow(
      'Installed documentation site is missing',
    );

    await rm(packagedSite);
    await mkdir(join(docsDir, '.vitepress'), { recursive: true });
    await mkdir(join(root, '.artifacts', 'docs'), { recursive: true });
    await symlink(outsideSite, join(root, '.artifacts', 'docs', 'site'));
    await expect(resolveDocsSiteDir(docsDir)).rejects.toThrow('pnpm docs:build');

    await mkdir(packagedSite, { recursive: true });
    await symlink(join(outsideSite, 'index.html'), join(packagedSite, 'index.html'));
    await expect(resolveDocsSiteDir(docsDir)).rejects.toThrow('pnpm docs:build');
  });

  test('maps validated readDoc pages and fragments to built HTML routes', async () => {
    const root = await createTempRoot();
    const docsDir = join(root, 'docs');
    const siteDir = join(root, 'docs-site');
    await mkdir(join(docsDir, '.vitepress'), { recursive: true });
    await mkdir(join(siteDir, 'domains', 'clients'), { recursive: true });
    await writeFile(join(siteDir, 'index.html'), '<h1>Home</h1>');
    await writeFile(join(siteDir, 'domains', 'clients', 'hosting.html'), '<h1>Hosting</h1>');
    const siteRoot = await realpath(siteDir);

    expect(parseDocsRoute('../../docs/domains/clients/hosting.md#options')).toEqual({
      pathname: '/domains/clients/hosting.html',
      fragment: 'options',
    });
    expect(() => parseDocsRoute('../package.json')).toThrow('Expected index.md');
    expect(() => parseDocsRoute('index.md#\nboom')).toThrow('Expected index.md');

    expect(await resolveDocsRoute('index.md', siteRoot, docsDir)).toEqual({
      pathname: '/',
      fragment: '',
    });
    expect(await resolveDocsRoute('domains/clients/hosting.md', siteRoot, docsDir)).toEqual({
      pathname: '/domains/clients/hosting.html',
      fragment: '',
    });
    expect(
      await resolveDocsRoute('../../docs/domains/clients/hosting.md#options', siteRoot, docsDir),
    ).toEqual({
      pathname: '/domains/clients/hosting.html',
      fragment: 'options',
    });
    await expect(resolveDocsRoute('../package.json', siteRoot, docsDir)).rejects.toThrow(
      'Expected index.md',
    );
    await expect(resolveDocsRoute('index.md#\nboom', siteRoot, docsDir)).rejects.toThrow(
      'Expected index.md',
    );
    await expect(resolveDocsRoute('domains/clients/zcp.md', siteRoot, docsDir)).rejects.toThrow(
      'pnpm docs:build',
    );
  });
});
