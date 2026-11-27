import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { DiskScope, ScopePaths } from '@zf/config';
import type { GitRunner, PnpmRunner, ProcessRunResult } from '../commands/context.ts';
import type { GitPackageSource, NpmPackageSource, ParsedPackageSource } from './source-parser.ts';

export interface DiskInstallerOptions {
  readonly paths: ScopePaths;
  readonly pnpmRunner: PnpmRunner;
  readonly gitRunner: GitRunner;
}

export interface InstalledPathStatus {
  readonly installedPath: string;
  readonly installed: boolean;
}

const NPM_BOOTSTRAP_JSON = `${JSON.stringify({ name: 'zedflow-packages', private: true }, null, 2)}\n`;

const pathKind = async (target: string): Promise<'dir' | 'file' | 'missing'> => {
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

const assertCommandOk = (result: ProcessRunResult, label: string): void => {
  if (result.exitCode !== 0) {
    const detail = result.stderr.trim() || result.stdout.trim();
    throw new Error(
      detail.length > 0 ? `${label}: ${detail}` : `${label} (exit ${result.exitCode})`,
    );
  }
};

const npmTargetDir = (paths: ScopePaths, scope: DiskScope, name: string): string =>
  join(paths.npmPackagesDir(scope), 'node_modules', ...name.split('/'));

const gitTargetDir = (paths: ScopePaths, scope: DiskScope, parsed: GitPackageSource): string =>
  join(paths.gitPackagesDir(scope), parsed.host, ...parsed.path.split('/'));

const ensureNpmDir = async (paths: ScopePaths, scope: DiskScope): Promise<string> => {
  const npmDir = paths.npmPackagesDir(scope);
  await mkdir(npmDir, { recursive: true });
  const pkgFile = join(npmDir, 'package.json');
  if ((await pathKind(pkgFile)) === 'missing') {
    await writeFile(pkgFile, NPM_BOOTSTRAP_JSON, 'utf8');
  }
  return npmDir;
};

const installGitDependencies = async (pnpm: PnpmRunner, targetDir: string): Promise<void> => {
  if ((await pathKind(join(targetDir, 'package.json'))) === 'file') {
    const result = await pnpm.run(['install'], targetDir);
    assertCommandOk(result, `pnpm install failed in ${targetDir}`);
  }
};

export class PackageDiskInstaller {
  readonly #paths: ScopePaths;
  readonly #pnpm: PnpmRunner;
  readonly #git: GitRunner;

  public constructor(options: DiskInstallerOptions) {
    this.#paths = options.paths;
    this.#pnpm = options.pnpmRunner;
    this.#git = options.gitRunner;
  }

  public async resolveInstalledPath(
    parsed: ParsedPackageSource,
    scope: DiskScope,
  ): Promise<InstalledPathStatus> {
    if (parsed.type === 'npm') {
      const target = npmTargetDir(this.#paths, scope, parsed.name);
      return { installedPath: target, installed: (await pathKind(target)) === 'dir' };
    }
    if (parsed.type === 'git') {
      const target = gitTargetDir(this.#paths, scope, parsed);
      return { installedPath: target, installed: (await pathKind(target)) === 'dir' };
    }
    return this.#resolveLocalPath(parsed.path, scope);
  }

  public async install(parsed: ParsedPackageSource, scope: DiskScope): Promise<string> {
    if (parsed.type === 'npm') {
      return this.#installNpm(parsed, scope);
    }
    if (parsed.type === 'git') {
      return this.#installGit(parsed, scope);
    }
    const target = resolve(this.#paths.cwd, parsed.path);
    if ((await pathKind(target)) !== 'dir') {
      throw new Error(`Local package directory does not exist: "${target}"`);
    }
    return target;
  }

  public async remove(parsed: ParsedPackageSource, scope: DiskScope): Promise<void> {
    if (parsed.type === 'npm') {
      const npmDir = this.#paths.npmPackagesDir(scope);
      if ((await pathKind(join(npmDir, 'package.json'))) === 'file') {
        assertCommandOk(
          await this.#pnpm.run(['remove', parsed.name], npmDir),
          `pnpm remove ${parsed.name} failed`,
        );
      }
      return;
    }
    if (parsed.type === 'git') {
      await rm(gitTargetDir(this.#paths, scope, parsed), { recursive: true, force: true });
    }
  }

  public async update(
    parsed: ParsedPackageSource,
    scope: DiskScope,
  ): Promise<'updated' | 'skipped'> {
    if (parsed.type === 'local') {
      return 'skipped';
    }
    if (parsed.type === 'npm') {
      await this.#updateNpm(parsed, scope);
      return 'updated';
    }
    await this.#updateGit(parsed, scope);
    return 'updated';
  }

  async #resolveLocalPath(rawPath: string, scope: DiskScope): Promise<InstalledPathStatus> {
    if (isAbsolute(rawPath)) {
      return { installedPath: rawPath, installed: (await pathKind(rawPath)) === 'dir' };
    }
    const primaryBase = scope === 'project' ? this.#paths.cwd : this.#paths.rootDir(scope);
    const primary = resolve(primaryBase, rawPath);
    if ((await pathKind(primary)) === 'dir') {
      return { installedPath: primary, installed: true };
    }
    const secondary = resolve(this.#paths.rootDir(scope), rawPath);
    if (secondary !== primary && (await pathKind(secondary)) === 'dir') {
      return { installedPath: secondary, installed: true };
    }
    return { installedPath: primary, installed: false };
  }

  async #installNpm(parsed: NpmPackageSource, scope: DiskScope): Promise<string> {
    const npmDir = await ensureNpmDir(this.#paths, scope);
    assertCommandOk(
      await this.#pnpm.run(['add', parsed.spec], npmDir),
      `pnpm add ${parsed.spec} failed`,
    );
    return npmTargetDir(this.#paths, scope, parsed.name);
  }

  async #updateNpm(parsed: NpmPackageSource, scope: DiskScope): Promise<void> {
    const npmDir = await ensureNpmDir(this.#paths, scope);
    const exists = (await pathKind(npmTargetDir(this.#paths, scope, parsed.name))) === 'dir';
    const args = parsed.pinned || !exists ? ['add', parsed.spec] : ['update', parsed.name];
    assertCommandOk(await this.#pnpm.run(args, npmDir), `pnpm ${args.join(' ')} failed`);
  }

  async #installGit(parsed: GitPackageSource, scope: DiskScope): Promise<string> {
    const targetDir = gitTargetDir(this.#paths, scope, parsed);
    if ((await pathKind(targetDir)) === 'dir') {
      await this.#updateGit(parsed, scope);
      return targetDir;
    }
    const parentDir = dirname(targetDir);
    await mkdir(parentDir, { recursive: true });
    assertCommandOk(
      await this.#git.run(['clone', parsed.cloneUrl, targetDir], parentDir),
      `git clone ${parsed.cloneUrl} failed`,
    );
    if (parsed.ref !== undefined) {
      assertCommandOk(
        await this.#git.run(['checkout', parsed.ref], targetDir),
        `git checkout ${parsed.ref} failed`,
      );
    }
    await installGitDependencies(this.#pnpm, targetDir);
    return targetDir;
  }

  async #updateGit(parsed: GitPackageSource, scope: DiskScope): Promise<void> {
    const targetDir = gitTargetDir(this.#paths, scope, parsed);
    if ((await pathKind(targetDir)) !== 'dir') {
      await this.#installGit(parsed, scope);
      return;
    }
    if (parsed.ref !== undefined) {
      assertCommandOk(
        await this.#git.run(['fetch', '--tags', 'origin'], targetDir),
        `git fetch failed for ${parsed.raw}`,
      );
      assertCommandOk(
        await this.#git.run(['checkout', parsed.ref], targetDir),
        `git checkout ${parsed.ref} failed`,
      );
    } else {
      assertCommandOk(
        await this.#git.run(['pull', '--ff-only'], targetDir),
        `git pull failed for ${parsed.raw}`,
      );
    }
    await installGitDependencies(this.#pnpm, targetDir);
  }
}
