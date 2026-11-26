import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export type DiskScope = 'global' | 'project';

export interface ScopePathsOptions {
  readonly cwd?: string;
  readonly globalDir?: string;
}

export class ScopePaths {
  readonly #cwd: string;
  readonly #globalDir: string;

  public constructor(options: ScopePathsOptions = {}) {
    this.#cwd = resolve(options.cwd ?? process.cwd());
    this.#globalDir = resolve(options.globalDir ?? join(homedir(), '.zedflow'));
  }

  public get cwd(): string {
    return this.#cwd;
  }

  public get globalDir(): string {
    return this.#globalDir;
  }

  public get projectDir(): string {
    return join(this.#cwd, '.zedflow');
  }

  public rootDir(scope: DiskScope): string {
    return scope === 'global' ? this.#globalDir : this.projectDir;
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

  public runsDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'runs');
  }
}
