import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { getDocsPath, readDoc } from '@zf/kit';
import { hasConfinedRegularFileSync, hasControlChar } from './docs-site-files.ts';

export interface DocsRoute {
  readonly pathname: string;
  readonly fragment: string;
}

const resolveSiteCandidate = (candidateDir: string): string | undefined => {
  try {
    if (!statSync(candidateDir).isDirectory()) {
      return undefined;
    }
    const siteRoot = realpathSync(candidateDir);
    return hasConfinedRegularFileSync(siteRoot, 'index.html') ? siteRoot : undefined;
  } catch {
    return undefined;
  }
};

const splitPageAndFragment = (
  page: string,
): { readonly canonical: string; readonly fragment: string } => {
  const hashIndex = page.indexOf('#');
  const rawPath = hashIndex === -1 ? page : page.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? '' : page.slice(hashIndex + 1);
  return { canonical: rawPath.replace(/^(?:\.\.\/\.\.\/)?docs\//, ''), fragment };
};

const missingPageMessage = (htmlFile: string, docsDir: string): string => {
  const hint = existsSync(join(docsDir, '.vitepress'))
    ? ' Run `pnpm docs:build` and try again.'
    : '';
  return `Built documentation page "${htmlFile}" is missing.${hint}`;
};

/** Locate the immutable built VitePress site anchored from getDocsPath(), never cwd. */
export const resolveDocsSiteDir = (docsDir: string = getDocsPath()): string => {
  const installRoot = dirname(docsDir);
  const packaged = resolveSiteCandidate(join(installRoot, 'docs-site'));
  if (packaged !== undefined) {
    return packaged;
  }
  const source = resolveSiteCandidate(join(installRoot, '.artifacts', 'docs', 'site'));
  if (source !== undefined) {
    return source;
  }
  if (existsSync(join(docsDir, '.vitepress'))) {
    throw new Error('Built documentation site is missing. Run `pnpm docs:build` and try again.');
  }
  throw new Error('Installed documentation site is missing from this Zedflow package.');
};

/** Validate a docs deep link using readDoc semantics and verify the built HTML target exists. */
export const resolveDocsRoute = (
  page: string,
  siteRoot: string,
  docsDir: string = getDocsPath(),
  validatePage: (target: string) => string = readDoc,
): DocsRoute => {
  if (hasControlChar(page)) {
    throw new Error('Expected index.md or a Markdown page under domains/');
  }
  validatePage(page);
  const { canonical, fragment } = splitPageAndFragment(page);
  const isIndex = canonical === 'index.md';
  const htmlFile = isIndex ? 'index.html' : `${canonical.slice(0, -3)}.html`;
  if (!hasConfinedRegularFileSync(siteRoot, htmlFile)) {
    throw new Error(missingPageMessage(htmlFile, docsDir));
  }
  return { pathname: isIndex ? '/' : `/${htmlFile}`, fragment };
};
