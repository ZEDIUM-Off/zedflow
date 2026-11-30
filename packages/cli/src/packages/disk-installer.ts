import { mkdir, rm } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { DiskScope, PackageCategory, ScopePaths } from '@zf/config';
import type { GitRunner, PnpmRunner } from '../commands/context.ts';
import type { GitPackageSource, NpmPackageSource, ParsedPackageSource } from './source-parser.ts';
import { assertCommandOk, ensureNpmDir, installScopeDependencies, pathKind } from './workspace.ts';

export interface DiskInstallerOptions {
  readonly paths: ScopePaths;
  readonly pnpmRunner: PnpmRunner;
  readonly gitRunner: GitRunner;
}

export interface InstalledPathStatus {
  readonly installedPath: string;
  readonly installed: boolean;
}

const npmTargetDir = (
  paths: ScopePaths,
  scope: DiskScope,
  category: PackageCategory,
  name: string,
): string => join(paths.npmPackagesDir(scope, category), 'node_modules', ...name.split('/'));

const gitTargetDir = (
  paths: ScopePaths,
  scope: DiskScope,
  category: PackageCategory,
  parsed: GitPackageSource,
): string => join(paths.gitPackagesDir(scope, category), parsed.host, ...parsed.path.split('/'));

const resolveLocalPath = async (
  paths: ScopePaths,
  rawPath: string,
  scope: DiskScope,
): Promise<InstalledPathStatus> => {
  if (isAbsolute(rawPath)) {
    return { installedPath: rawPath, installed: (await pathKind(rawPath)) === 'dir' };
  }
  const primaryBase = scope === 'project' ? paths.cwd : paths.rootDir(scope);
  const primary = resolve(primaryBase, rawPath);
  if ((await pathKind(primary)) === 'dir') {
    return { installedPath: primary, installed: true };
  }
  const secondary = resolve(paths.rootDir(scope), rawPath);
  if (secondary !== primary && (await pathKind(secondary)) === 'dir') {
    return { installedPath: secondary, installed: true };
  }
  return { installedPath: primary, installed: false };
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
    category: PackageCategory = 'machines',
  ): Promise<InstalledPathStatus> {
    if (parsed.type === 'local') {
      return resolveLocalPath(this.#paths, parsed.path, scope);
    }
    const target =
      parsed.type === 'npm'
        ? npmTargetDir(this.#paths, scope, category, parsed.name)
        : gitTargetDir(this.#paths, scope, category, parsed);
    return { installedPath: target, installed: (await pathKind(target)) === 'dir' };
  }

  public async install(
    parsed: ParsedPackageSource,
    scope: DiskScope,
    category: PackageCategory = 'machines',
  ): Promise<string> {
    if (parsed.type === 'npm') {
      return this.#installNpm(parsed, scope, category);
    }
    if (parsed.type === 'git') {
      return this.#installGit(parsed, scope, category);
    }
    const target = resolve(this.#paths.cwd, parsed.path);
    if ((await pathKind(target)) !== 'dir') {
      throw new Error(`Local package directory does not exist: "${target}"`);
    }
    return target;
  }

  public async remove(
    parsed: ParsedPackageSource,
    scope: DiskScope,
    category: PackageCategory = 'machines',
  ): Promise<void> {
    if (parsed.type === 'npm') {
      const npmDir = this.#paths.npmPackagesDir(scope, category);
      if ((await pathKind(join(npmDir, 'package.json'))) === 'file') {
        assertCommandOk(
          await this.#pnpm.run(['remove', parsed.name], npmDir),
          `pnpm remove ${parsed.name} failed`,
        );
      }
      return;
    }
    if (parsed.type === 'git') {
      await rm(gitTargetDir(this.#paths, scope, category, parsed), {
        recursive: true,
        force: true,
      });
    }
  }

  public async update(
    parsed: ParsedPackageSource,
    scope: DiskScope,
    category: PackageCategory = 'machines',
  ): Promise<'updated' | 'skipped'> {
    if (parsed.type === 'local') {
      return 'skipped';
    }
    if (parsed.type === 'npm') {
      await this.#updateNpm(parsed, scope, category);
      return 'updated';
    }
    await this.#updateGit(parsed, scope, category);
    return 'updated';
  }

  async #installNpm(
    parsed: NpmPackageSource,
    scope: DiskScope,
    category: PackageCategory,
  ): Promise<string> {
    const npmDir = await ensureNpmDir(this.#paths, scope, category);
    assertCommandOk(
      await this.#pnpm.run(['add', parsed.spec], npmDir),
      `pnpm add ${parsed.spec} failed`,
    );
    return npmTargetDir(this.#paths, scope, category, parsed.name);
  }

  async #updateNpm(
    parsed: NpmPackageSource,
    scope: DiskScope,
    category: PackageCategory,
  ): Promise<void> {
    const npmDir = await ensureNpmDir(this.#paths, scope, category);
    const exists =
      (await pathKind(npmTargetDir(this.#paths, scope, category, parsed.name))) === 'dir';
    const args = parsed.pinned || !exists ? ['add', parsed.spec] : ['update', parsed.name];
    assertCommandOk(await this.#pnpm.run(args, npmDir), `pnpm ${args.join(' ')} failed`);
  }

  async #installGit(
    parsed: GitPackageSource,
    scope: DiskScope,
    category: PackageCategory,
  ): Promise<string> {
    const targetDir = gitTargetDir(this.#paths, scope, category, parsed);
    if ((await pathKind(targetDir)) === 'dir') {
      await this.#updateGit(parsed, scope, category);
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
    await installScopeDependencies(this.#pnpm, this.#paths, scope, targetDir);
    return targetDir;
  }

  async #updateGit(
    parsed: GitPackageSource,
    scope: DiskScope,
    category: PackageCategory,
  ): Promise<void> {
    const targetDir = gitTargetDir(this.#paths, scope, category, parsed);
    if ((await pathKind(targetDir)) !== 'dir') {
      await this.#installGit(parsed, scope, category);
      return;
    }
    const cmds =
      parsed.ref !== undefined
        ? [
            ['fetch', '--tags', 'origin'],
            ['checkout', parsed.ref],
          ]
        : [['pull', '--ff-only']];
    for (const args of cmds) {
      assertCommandOk(await this.#git.run(args, targetDir), `git ${args[0] ?? ''} failed`);
    }
    await installScopeDependencies(this.#pnpm, this.#paths, scope, targetDir);
  }
}
