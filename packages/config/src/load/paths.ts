import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export type DiskScope = 'global' | 'project';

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

  public runsDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'runs');
  }

  public npmPackagesDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'npm');
  }

  public gitPackagesDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'git');
  }
}
