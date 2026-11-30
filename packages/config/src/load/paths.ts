import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export type DiskScope = 'global' | 'project';

export type PackageCategory = 'machines' | 'tools' | 'actors';

export const PACKAGE_CATEGORIES: readonly PackageCategory[] = ['machines', 'tools', 'actors'];

export interface ScopePathsOptions {
  readonly cwd?: string;
  readonly globalDir?: string;
}

export class ScopePaths {
  public readonly cwd: string;
  public readonly globalDir: string;
  public readonly projectDir: string;

  public constructor(options: ScopePathsOptions = {}) {
    this.cwd = resolve(options.cwd ?? process.cwd());
    this.globalDir = resolve(options.globalDir ?? join(homedir(), '.zedflow'));
    this.projectDir = join(this.cwd, '.zedflow');
  }

  public rootDir(scope: DiskScope): string {
    return scope === 'global' ? this.globalDir : this.projectDir;
  }

  public settingsFile(scope: DiskScope): string {
    return join(this.rootDir(scope), 'settings.zf.json');
  }

  public authFile(scope: DiskScope): string {
    return join(this.rootDir(scope), 'auth.json');
  }

  public modelsFile(scope: DiskScope): string {
    return join(this.rootDir(scope), 'models.json');
  }

  public machinesDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'machines');
  }

  public toolsDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'tools');
  }

  public actorsDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'actors');
  }

  public runsDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'runs');
  }

  public npmPackagesDir(scope: DiskScope, category: PackageCategory = 'machines'): string {
    return join(this.rootDir(scope), category, 'npm');
  }

  public gitPackagesDir(scope: DiskScope, category: PackageCategory = 'machines'): string {
    return join(this.rootDir(scope), category, 'git');
  }
}

export const categoryDir = (
  paths: ScopePaths,
  scope: DiskScope,
  category: PackageCategory,
): string => join(paths.rootDir(scope), category);

export const pnpmWorkspaceFile = (paths: ScopePaths, scope: DiskScope): string =>
  join(paths.rootDir(scope), 'pnpm-workspace.yaml');

export const scopePackageJsonFile = (paths: ScopePaths, scope: DiskScope): string =>
  join(paths.rootDir(scope), 'package.json');
