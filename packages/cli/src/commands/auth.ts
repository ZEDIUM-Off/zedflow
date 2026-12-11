import { AuthFileStorage, type CredentialStore, formatAuthKey, ModelRegistry } from '@zf/ai';
import type { DiskScope } from '@zf/config';
import type { CliFlags, ParsedCliArgs } from '../args/parser.ts';
import {
  createTargetedCredentialStore,
  getOrCreateDeviceId,
  TerminalAuthInteraction,
  toPlainAuthInteraction,
} from './auth-interaction.ts';
import { AuthStatusInspector, type AuthTargetFlags, formatAuthStatusHuman } from './auth-status.ts';
import { type CliContext, parseScopeOption } from './context.ts';

export interface AuthCommandOptions {
  readonly createRegistry?: (credentials: CredentialStore) => ModelRegistry;
}

const LOGIN_USAGE =
  'Usage: zf auth login <provider> (--key <key>|--oauth) [--scope global|project] [--profile <name>|--machine <id>]';

const parseTargetFlags = (flags: CliFlags): AuthTargetFlags => {
  if (flags.profile !== undefined && flags.machine !== undefined) {
    throw new Error('Cannot specify both --profile and --machine');
  }
  return {
    ...(flags.profile !== undefined ? { profile: flags.profile } : {}),
    ...(flags.machine !== undefined ? { machineId: flags.machine } : {}),
  };
};

const removeKeyFromScopes = async (
  ctx: CliContext,
  targetKey: string,
  scopes: readonly DiskScope[],
): Promise<readonly DiskScope[]> => {
  const removedScopes: DiskScope[] = [];
  for (const scope of scopes) {
    const storage = new AuthFileStorage(ctx.paths.authFile(scope));
    if (await storage.remove(targetKey)) {
      removedScopes.push(scope);
    }
  }
  return removedScopes;
};

export class AuthCommand {
  readonly #statusInspector = new AuthStatusInspector();
  readonly #createRegistry: (credentials: CredentialStore) => ModelRegistry;

  public constructor(options: AuthCommandOptions = {}) {
    this.#createRegistry =
      options.createRegistry ?? ((credentials) => new ModelRegistry({ credentials }));
  }

  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    if (action === 'login') {
      return this.#login(ctx, parsed);
    }
    if (action === 'status') {
      return this.#status(ctx, parsed);
    }
    if (action === 'logout') {
      return this.#logout(ctx, parsed);
    }
    ctx.presenter.error(
      'Usage: zf auth <login <provider> (--key <key>|--oauth)|status|logout <provider>> [--scope global|project] [--profile <name>|--machine <id>]',
    );
    return 1;
  }

  async #login(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const provider = parsed.subargs[1];
    if (provider === undefined || provider.length === 0) {
      ctx.presenter.error(LOGIN_USAGE);
      return 1;
    }
    const target = parseTargetFlags(parsed.flags);
    const targetKey = formatAuthKey(provider, target);
    const scope = parseScopeOption(parsed.flags.scope, 'global');
    if (parsed.flags.oauth && parsed.flags.key !== undefined) {
      throw new Error('Cannot specify both --key and --oauth');
    }
    if (parsed.flags.oauth) {
      return this.#loginOAuth(ctx, provider, targetKey, { scope, ...target });
    }
    return this.#loginApiKey(ctx, provider, targetKey, {
      scope,
      ...(parsed.flags.key !== undefined ? { key: parsed.flags.key } : {}),
      ...target,
    });
  }

  async #loginApiKey(
    ctx: CliContext,
    provider: string,
    targetKey: string,
    opts: AuthTargetFlags & { readonly scope: DiskScope; readonly key?: string },
  ): Promise<number> {
    if (opts.key === undefined || opts.key.length === 0) {
      ctx.presenter.error(LOGIN_USAGE);
      return 1;
    }
    const storage = new AuthFileStorage(ctx.paths.authFile(opts.scope));
    await storage.set(targetKey, { type: 'api_key', key: opts.key });
    ctx.presenter.data(
      {
        ok: true,
        provider,
        key: targetKey,
        type: 'api_key',
        scope: opts.scope,
        file: storage.filePath,
        ...(opts.profile !== undefined ? { profile: opts.profile } : {}),
        ...(opts.machineId !== undefined ? { machineId: opts.machineId } : {}),
      },
      `Saved API key for "${targetKey}" in ${opts.scope} auth store`,
    );
    return 0;
  }

  async #loginOAuth(
    ctx: CliContext,
    provider: string,
    targetKey: string,
    opts: AuthTargetFlags & { readonly scope: DiskScope },
  ): Promise<number> {
    const storage = new AuthFileStorage(ctx.paths.authFile(opts.scope));
    const registry = this.#createRegistry(createTargetedCredentialStore(storage, targetKey));
    await registry.loadFromPaths(ctx.paths);
    const interaction = toPlainAuthInteraction(
      ctx.authInteraction ?? new TerminalAuthInteraction(ctx.presenter),
    );
    await registry.piModels.login(provider, 'oauth', interaction, {
      getDeviceId: () => getOrCreateDeviceId(ctx.paths.globalDir),
    });
    ctx.presenter.data(
      {
        ok: true,
        provider,
        key: targetKey,
        type: 'oauth',
        scope: opts.scope,
        file: storage.filePath,
        ...(opts.profile !== undefined ? { profile: opts.profile } : {}),
        ...(opts.machineId !== undefined ? { machineId: opts.machineId } : {}),
      },
      `Saved OAuth credentials for "${targetKey}" in ${opts.scope} auth store`,
    );
    return 0;
  }

  async #status(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const report = await this.#statusInspector.inspect(ctx, parseTargetFlags(parsed.flags));
    ctx.presenter.data(report, formatAuthStatusHuman(report));
    return 0;
  }

  async #logout(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const provider = parsed.subargs[1];
    if (provider === undefined || provider.length === 0) {
      ctx.presenter.error(
        'Usage: zf auth logout <provider> [--scope global|project] [--profile <name>|--machine <id>]',
      );
      return 1;
    }
    const target = parseTargetFlags(parsed.flags);
    const targetKey = formatAuthKey(provider, target);
    const scopes =
      parsed.flags.scope !== undefined
        ? [parseScopeOption(parsed.flags.scope, 'global')]
        : (['project', 'global'] as const);
    const removedScopes = await removeKeyFromScopes(ctx, targetKey, scopes);
    const removed = removedScopes.length > 0;
    const message = removed
      ? `Removed credentials for "${targetKey}" (${removedScopes.join(', ')})`
      : `No stored credentials found for "${targetKey}"`;
    ctx.presenter.data(
      { ok: true, provider, key: targetKey, removed, scopes: removedScopes, ...target },
      message,
    );
    return 0;
  }
}
