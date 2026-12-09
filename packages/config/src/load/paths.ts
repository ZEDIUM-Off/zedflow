import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export type DiskScope = 'global' | 'project';

export interface ScopePathsOptions {
  readonly cwd?: string | undefined;
  readonly globalDir?: string | undefined;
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

  public configFile(scope: DiskScope): string {
    return scope === 'global'
      ? join(this.globalDir, 'zedflow.config.ts')
      : join(this.cwd, 'zedflow.config.ts');
  }

  public cacheDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'cache');
  }

  public authFile(scope: DiskScope): string {
    return join(this.rootDir(scope), 'auth.json');
  }

  public modelsFile(scope: DiskScope): string {
    return join(this.rootDir(scope), 'models.json');
  }

  public runsDir(scope: DiskScope): string {
    return join(this.rootDir(scope), 'runs');
  }
}
