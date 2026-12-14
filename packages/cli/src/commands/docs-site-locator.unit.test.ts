import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { resolveDocsRoute, resolveDocsSiteDir } from './docs-site-locator.ts';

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

    expect(() => resolveDocsSiteDir(docsDir)).toThrow('pnpm docs:build');

    const sourceSite = join(root, '.artifacts', 'docs', 'site');
    await mkdir(sourceSite, { recursive: true });
    await writeFile(join(sourceSite, 'index.html'), '<h1>Source</h1>');
    expect(resolveDocsSiteDir(docsDir)).toBe(await realpath(sourceSite));

    const packagedSite = join(root, 'docs-site');
    await mkdir(packagedSite, { recursive: true });
    await writeFile(join(packagedSite, 'index.html'), '<h1>Packaged</h1>');
    expect(resolveDocsSiteDir(docsDir)).toBe(await realpath(packagedSite));
  });

  test('reports missing packaged site and rejects symlinked index.html', async () => {
    const root = await createTempRoot();
    const docsDir = join(root, 'docs');
    const packagedSite = join(root, 'docs-site');
    await mkdir(docsDir, { recursive: true });
    await mkdir(packagedSite, { recursive: true });
    await writeFile(join(root, 'outside.html'), '<h1>Outside</h1>');
    await symlink(join(root, 'outside.html'), join(packagedSite, 'index.html'));

    expect(() => resolveDocsSiteDir(docsDir)).toThrow('Installed documentation site is missing');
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

    expect(resolveDocsRoute('index.md', siteRoot, docsDir)).toEqual({
      pathname: '/',
      fragment: '',
    });
    expect(resolveDocsRoute('domains/clients/hosting.md', siteRoot, docsDir)).toEqual({
      pathname: '/domains/clients/hosting.html',
      fragment: '',
    });
    expect(
      resolveDocsRoute('../../docs/domains/clients/hosting.md#options', siteRoot, docsDir),
    ).toEqual({
      pathname: '/domains/clients/hosting.html',
      fragment: 'options',
    });
    expect(() => resolveDocsRoute('../package.json', siteRoot, docsDir)).toThrow(
      'Expected index.md',
    );
    expect(() => resolveDocsRoute('index.md#\nboom', siteRoot, docsDir)).toThrow(
      'Expected index.md',
    );
    expect(() => resolveDocsRoute('domains/clients/zcp.md', siteRoot, docsDir)).toThrow(
      'pnpm docs:build',
    );
  });
});
