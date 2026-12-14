import { existsSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getDocsPath, parseDocLink, readDoc } from '@zf/kit';
import { ConfinedSiteStore, hasControlChar } from './docs-site-files.ts';

export interface DocsRoute {
  readonly pathname: string;
  readonly fragment: string;
}

const isRegularDir = async (dir: string): Promise<boolean> => {
  const stat = await lstat(dir);
  return !stat.isSymbolicLink() && stat.isDirectory();
};

const resolveSiteCandidate = async (
  installRoot: string,
  segments: readonly string[],
): Promise<string | undefined> => {
  try {
    let current = installRoot;
    for (const segment of segments) {
      current = join(current, segment);
      if (!(await isRegularDir(current))) {
        return undefined;
      }
    }
    const store = new ConfinedSiteStore(current);
    return (await store.hasFile(['index.html'])) ? store.siteRoot : undefined;
  } catch {
    return undefined;
  }
};

const missingPageMessage = (htmlFile: string, docsDir: string): string => {
  const hint = existsSync(join(docsDir, '.vitepress'))
    ? ' Run `pnpm docs:build` and try again.'
    : '';
  return `Built documentation page "${htmlFile}" is missing.${hint}`;
};

/** Locate the immutable built VitePress site anchored from getDocsPath(), never cwd. */
export const resolveDocsSiteDir = async (docsDir: string = getDocsPath()): Promise<string> => {
  const installRoot = dirname(docsDir);
  const packaged = await resolveSiteCandidate(installRoot, ['docs-site']);
  if (packaged !== undefined) {
    return packaged;
  }
  const source = await resolveSiteCandidate(installRoot, ['.artifacts', 'docs', 'site']);
  if (source !== undefined) {
    return source;
  }
  if (existsSync(join(docsDir, '.vitepress'))) {
    throw new Error('Built documentation site is missing. Run `pnpm docs:build` and try again.');
  }
  throw new Error('Installed documentation site is missing from this Zedflow package.');
};

/** Validate a docs deep link using readDoc semantics without requiring a built site. */
export const parseDocsRoute = (page: string): DocsRoute => {
  if (hasControlChar(page)) {
    throw new Error('Expected index.md or a Markdown page under domains/');
  }
  const { page: canonical, fragment } = parseDocLink(page);
  readDoc(page);
  const isIndex = canonical === 'index.md';
  return { pathname: isIndex ? '/' : `/${canonical.slice(0, -3)}.html`, fragment };
};

/** Verify that a validated docs route has a confined regular HTML file in the built site. */
export const verifyBuiltDocsRoute = async (
  route: DocsRoute,
  siteRoot: string,
  docsDir: string = getDocsPath(),
): Promise<DocsRoute> => {
  const htmlFile = route.pathname === '/' ? 'index.html' : route.pathname.slice(1);
  if (!(await new ConfinedSiteStore(siteRoot).hasFile(htmlFile.split('/')))) {
    throw new Error(missingPageMessage(htmlFile, docsDir));
  }
  return route;
};

/** Validate a docs deep link using readDoc semantics and verify the built HTML target exists. */
export const resolveDocsRoute = async (
  page: string,
  siteRoot: string,
  docsDir: string = getDocsPath(),
): Promise<DocsRoute> => verifyBuiltDocsRoute(parseDocsRoute(page), siteRoot, docsDir);
