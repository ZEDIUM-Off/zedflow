import type { ParsedCliArgs } from '../args/parser.ts';
import {
  type CliContext,
  createDefaultPnpmRunner,
  parseScopeOption,
  type PnpmRunner,
} from './context.ts';

const targetDirectory = (ctx: CliContext, scope: 'global' | 'project'): string =>
  scope === 'global' ? ctx.paths.globalDir : ctx.paths.cwd;

const parseListOutput = (stdout: string): unknown => {
  const trimmed = stdout.trim();
  if (trimmed.length === 0) {
    return [];
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed.split('\n').filter(Boolean);
  }
};

export class PackagesCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    const runner = ctx.pnpmRunner ?? createDefaultPnpmRunner();
    if (action === 'add') {
      return this.#mutate(ctx, parsed, runner, 'add');
    }
    if (action === 'remove') {
      return this.#mutate(ctx, parsed, runner, 'remove');
    }
    if (action === 'list') {
      return this.#list(ctx, parsed, runner);
    }
    ctx.presenter.error(
      'Usage: zf packages <add <spec>|remove <name>|list> [--scope project|global]',
    );
    return 1;
  }

  async #mutate(
    ctx: CliContext,
    parsed: ParsedCliArgs,
    runner: PnpmRunner,
    verb: 'add' | 'remove',
  ): Promise<number> {
    const spec = parsed.subargs[1];
    if (spec === undefined || spec.length === 0) {
      ctx.presenter.error(`Usage: zf packages ${verb} <spec> [--scope project|global]`);
      return 1;
    }
    const scope = parseScopeOption(parsed.flags.scope, 'project');
    const cwd = targetDirectory(ctx, scope);
    const result = await runner.run([verb, spec], cwd);
    if (result.exitCode !== 0) {
      ctx.presenter.error(result.stderr.trim() || `pnpm ${verb} failed for "${spec}"`);
      return result.exitCode;
    }
    ctx.presenter.data(
      { ok: true, action: verb, spec, scope, cwd, stdout: result.stdout.trim() },
      `Successfully ran pnpm ${verb} ${spec} in ${scope} (${cwd})`,
    );
    return 0;
  }

  async #list(ctx: CliContext, parsed: ParsedCliArgs, runner: PnpmRunner): Promise<number> {
    const scope = parseScopeOption(parsed.flags.scope, 'project');
    const cwd = targetDirectory(ctx, scope);
    const result = await runner.run(['list', '--depth=0', '--json'], cwd);
    if (result.exitCode !== 0) {
      ctx.presenter.error(result.stderr.trim() || 'pnpm list failed');
      return result.exitCode;
    }
    const packages = parseListOutput(result.stdout);
    const human = result.stdout.trim() || 'No packages installed.';
    ctx.presenter.data({ scope, cwd, packages }, human);
    return 0;
  }
}
