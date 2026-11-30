import { type DiskScope, PACKAGE_CATEGORIES, type PackageCategory } from '@zf/config';
import type { ParsedCliArgs } from '../args/parser.ts';
import {
  type InstalledPackageInfo,
  PackageManager,
  type PackageUpdateItem,
} from '../packages/manager.ts';
import { type CliContext, parseScopeOption } from './context.ts';

const USAGE =
  'Usage: zf packages <install|add <source>|remove <source>|update [<source>]|list> [--kind machines|tools|actors] [--scope project|global] [-l|--local]';

const parseCategoryOption = (raw: string | undefined): PackageCategory | undefined => {
  if (raw === undefined) {
    return undefined;
  }
  const match = PACKAGE_CATEGORIES.find((entry) => entry === raw);
  if (match === undefined) {
    throw new Error(`Invalid --kind "${raw}": expected one of ${PACKAGE_CATEGORIES.join(', ')}`);
  }
  return match;
};

const resolveActionScope = (parsed: ParsedCliArgs): DiskScope => {
  if (parsed.flags.local) {
    if (parsed.flags.scope === 'global') {
      throw new Error('Cannot combine --local with --scope global');
    }
    return 'project';
  }
  return parseScopeOption(parsed.flags.scope, 'project');
};

const resolveListScopes = (parsed: ParsedCliArgs): readonly DiskScope[] => {
  if (!parsed.flags.local && parsed.flags.scope === undefined) {
    return ['project', 'global'];
  }
  return [resolveActionScope(parsed)];
};

const formatBadge = (pkg: InstalledPackageInfo): string => {
  if (
    pkg.type === 'git' &&
    pkg.host !== undefined &&
    pkg.maintainer !== undefined &&
    pkg.repo !== undefined
  ) {
    return `git ${pkg.host}/${pkg.maintainer}/${pkg.repo}`;
  }
  return pkg.type;
};

const formatCounts = (pkg: InstalledPackageInfo): string => {
  const mLabel = pkg.machinesCount === 1 ? 'machine' : 'machines';
  const tLabel = pkg.toolsCount === 1 ? 'tool' : 'tools';
  const aLabel = pkg.actorsCount === 1 ? 'actor' : 'actors';
  return `${String(pkg.machinesCount)} ${mLabel}, ${String(pkg.toolsCount)} ${tLabel}, ${String(pkg.actorsCount)} ${aLabel}`;
};

const formatPackageLine = (pkg: InstalledPackageInfo): string => {
  const pinValue = pkg.version ?? pkg.ref;
  const pin = pkg.pinned && pinValue !== undefined ? `  pinned:${pinValue}` : '';
  const state = pkg.installed ? '' : '  (not installed)';
  return `  ${pkg.source}  [${pkg.category}]  [${formatBadge(pkg)}]${pin}  (${formatCounts(pkg)})${state}`;
};

const formatPackagesList = (packages: readonly InstalledPackageInfo[]): string => {
  if (packages.length === 0) {
    return 'No packages installed.';
  }
  const sections: string[] = [];
  for (const scope of ['project', 'global'] as const) {
    const group = packages.filter((pkg) => pkg.scope === scope);
    if (group.length > 0) {
      sections.push(`${scope}:\n${group.map(formatPackageLine).join('\n')}`);
    }
  }
  return sections.join('\n\n');
};

const formatUpdateSummary = (items: readonly PackageUpdateItem[], scope: DiskScope): string => {
  if (items.length === 0) {
    return `No packages configured in ${scope} scope.`;
  }
  return items
    .map((item) => `${item.status} ${item.source} [${item.category}, ${item.type}, ${item.scope}]`)
    .join('\n');
};

export class PackagesCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    if (action === 'install' || action === 'add') {
      return this.#install(ctx, parsed);
    }
    if (action === 'remove') {
      return this.#remove(ctx, parsed);
    }
    if (action === 'update') {
      return this.#update(ctx, parsed);
    }
    if (action === 'list') {
      return this.#list(ctx, parsed);
    }
    ctx.presenter.error(USAGE);
    return 1;
  }

  #createManager(ctx: CliContext): PackageManager {
    return new PackageManager({
      paths: ctx.paths,
      ...(ctx.pnpmRunner !== undefined ? { pnpmRunner: ctx.pnpmRunner } : {}),
      ...(ctx.gitRunner !== undefined ? { gitRunner: ctx.gitRunner } : {}),
    });
  }

  async #install(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const source = parsed.subargs[1];
    if (source === undefined || source.length === 0) {
      ctx.presenter.error(
        'Usage: zf packages install <source> [--kind machines|tools|actors] [--scope project|global] [-l|--local]',
      );
      return 1;
    }
    const scope = resolveActionScope(parsed);
    const category = parseCategoryOption(parsed.flags.kind);
    const installed = await this.#createManager(ctx).install(source, scope, category);
    ctx.presenter.data(
      { ok: true, action: 'install', scope, package: installed },
      `Installed ${installed.source} [${installed.category}] [${formatBadge(installed)}] in ${scope} (${formatCounts(installed)})`,
    );
    return 0;
  }

  async #remove(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const source = parsed.subargs[1];
    if (source === undefined || source.length === 0) {
      ctx.presenter.error(
        'Usage: zf packages remove <source> [--kind machines|tools|actors] [--scope project|global] [-l|--local]',
      );
      return 1;
    }
    const scope = resolveActionScope(parsed);
    const category = parseCategoryOption(parsed.flags.kind);
    const result = await this.#createManager(ctx).remove(source, scope, category);
    if (!result.removed) {
      ctx.presenter.error(`Package "${source}" is not installed in ${scope} scope`);
      return 1;
    }
    ctx.presenter.data(
      { ok: true, action: 'remove', ...result },
      `Removed ${result.source} from ${scope} scope`,
    );
    return 0;
  }

  async #update(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const scope = resolveActionScope(parsed);
    const category = parseCategoryOption(parsed.flags.kind);
    const filterSource = parsed.subargs[1];
    const updated = await this.#createManager(ctx).update(scope, filterSource, category);
    ctx.presenter.data(
      { ok: true, action: 'update', scope, packages: updated },
      formatUpdateSummary(updated, scope),
    );
    return 0;
  }

  async #list(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const scopes = resolveListScopes(parsed);
    const category = parseCategoryOption(parsed.flags.kind);
    const packages = await this.#createManager(ctx).list(scopes, category);
    ctx.presenter.data({ scopes, packages }, formatPackagesList(packages));
    return 0;
  }
}
