import { mkdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type DiskScope,
  type PackageCategory,
  pnpmWorkspaceFile,
  type ScopePaths,
  scopePackageJsonFile,
} from '@zf/config';
import type { PnpmRunner, ProcessRunResult } from '../commands/context.ts';

export const SCOPE_WORKSPACE_GLOBS: readonly string[] = [
  'machines/**',
  'tools/**',
  'actors/**',
  '!**/node_modules/**',
  '!**/.git/**',
];

const SCOPE_WORKSPACE_YAML = `packages:\n${SCOPE_WORKSPACE_GLOBS.map((glob) => `  - '${glob}'`).join('\n')}\n`;

const SCOPE_PACKAGE_JSON = `${JSON.stringify({ name: 'zedflow-scope', private: true }, null, 2)}\n`;

export const pathKind = async (target: string): Promise<'dir' | 'file' | 'missing'> => {
  try {
    const info = await stat(target);
    return info.isDirectory() ? 'dir' : 'file';
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
      return 'missing';
    }
    throw error;
  }
};

export const assertCommandOk = (result: ProcessRunResult, label: string): void => {
  if (result.exitCode !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new Error(
      detail.length > 0 ? `${label}: ${detail}` : `${label} (exit ${String(result.exitCode)})`,
    );
  }
};

export const ensureScopeWorkspace = async (
  paths: ScopePaths,
  scope: DiskScope,
): Promise<string> => {
  const scopeRoot = paths.rootDir(scope);
  await mkdir(scopeRoot, { recursive: true });
  const workspacePath = pnpmWorkspaceFile(paths, scope);
  if ((await pathKind(workspacePath)) !== 'file') {
    await writeFile(workspacePath, SCOPE_WORKSPACE_YAML, 'utf8');
  }
  const pkgPath = scopePackageJsonFile(paths, scope);
  if ((await pathKind(pkgPath)) !== 'file') {
    await writeFile(pkgPath, SCOPE_PACKAGE_JSON, 'utf8');
  }
  return scopeRoot;
};

export const ensureNpmDir = async (
  paths: ScopePaths,
  scope: DiskScope,
  category: PackageCategory,
): Promise<string> => {
  await ensureScopeWorkspace(paths, scope);
  const npmDir = paths.npmPackagesDir(scope, category);
  await mkdir(npmDir, { recursive: true });
  const pkgFile = join(npmDir, 'package.json');
  if ((await pathKind(pkgFile)) === 'missing') {
    const bootstrap = `${JSON.stringify({ name: `zedflow-packages-${category}`, private: true }, null, 2)}\n`;
    await writeFile(pkgFile, bootstrap, 'utf8');
  }
  return npmDir;
};

export const installScopeDependencies = async (
  pnpm: PnpmRunner,
  paths: ScopePaths,
  scope: DiskScope,
  packageDir: string,
): Promise<void> => {
  if ((await pathKind(join(packageDir, 'package.json'))) !== 'file') {
    return;
  }
  const scopeRoot = await ensureScopeWorkspace(paths, scope);
  const hasOwnWorkspace = (await pathKind(join(packageDir, 'pnpm-workspace.yaml'))) === 'file';
  const installCwd = hasOwnWorkspace ? packageDir : scopeRoot;
  const result = await pnpm.run(['install'], installCwd);
  assertCommandOk(result, `pnpm install failed in ${installCwd}`);
};
