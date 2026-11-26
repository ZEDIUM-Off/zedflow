import { AuthFileStorage, LayeredCredentialStore } from '@zf/ai';
import type { ParsedCliArgs } from '../args/parser.ts';
import { type CliContext, parseScopeOption } from './context.ts';

interface AuthStatusEntry {
  readonly provider: string;
  readonly type: string;
  readonly scope: string;
  readonly source: string;
}

const formatStatusHuman = (entries: readonly AuthStatusEntry[]): string => {
  if (entries.length === 0) {
    return 'No credentials configured.';
  }
  return entries
    .map((entry) => `${entry.provider}  ${entry.type}  (${entry.scope}: ${entry.source})`)
    .join('\n');
};

const removeProviderFromScopes = async (
  ctx: CliContext,
  provider: string,
  scopes: readonly ('global' | 'project')[],
): Promise<readonly string[]> => {
  const removedScopes: string[] = [];
  for (const scope of scopes) {
    const storage = new AuthFileStorage(ctx.paths.authFile(scope));
    if (await storage.remove(provider)) {
      removedScopes.push(scope);
    }
  }
  return removedScopes;
};

export class AuthCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    if (action === 'login') {
      return this.#login(ctx, parsed);
    }
    if (action === 'status') {
      return this.#status(ctx);
    }
    if (action === 'logout') {
      return this.#logout(ctx, parsed);
    }
    ctx.presenter.error(
      'Usage: zf auth <login <provider> --key <key>|status|logout <provider>> [--scope global|project]',
    );
    return 1;
  }

  async #login(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const provider = parsed.subargs[1];
    const key = parsed.flags.key;
    if (provider === undefined || key === undefined || key.length === 0) {
      ctx.presenter.error('Usage: zf auth login <provider> --key <key> [--scope global|project]');
      return 1;
    }
    const scope = parseScopeOption(parsed.flags.scope, 'global');
    const storage = new AuthFileStorage(ctx.paths.authFile(scope));
    await storage.set(provider, { type: 'api_key', key });
    ctx.presenter.data(
      { ok: true, provider, scope, file: storage.filePath },
      `Saved API key for "${provider}" in ${scope} auth store`,
    );
    return 0;
  }

  async #status(ctx: CliContext): Promise<number> {
    const store = new LayeredCredentialStore({ paths: ctx.paths, env: ctx.env });
    const infos = await store.list();
    const entries: AuthStatusEntry[] = [];
    for (const info of infos) {
      const resolved = await store.resolveWithProvenance(info.providerId);
      entries.push({
        provider: info.providerId,
        type: info.type,
        scope: resolved?.scope ?? 'unknown',
        source: resolved?.source ?? '',
      });
    }
    ctx.presenter.data({ providers: entries }, formatStatusHuman(entries));
    return 0;
  }

  async #logout(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const provider = parsed.subargs[1];
    if (provider === undefined || provider.length === 0) {
      ctx.presenter.error('Usage: zf auth logout <provider> [--scope global|project]');
      return 1;
    }
    const scopes =
      parsed.flags.scope !== undefined
        ? [parseScopeOption(parsed.flags.scope, 'global')]
        : (['project', 'global'] as const);
    const removedScopes = await removeProviderFromScopes(ctx, provider, scopes);
    const removed = removedScopes.length > 0;
    const message = removed
      ? `Removed credentials for "${provider}" (${removedScopes.join(', ')})`
      : `No stored credentials found for "${provider}"`;
    ctx.presenter.data({ ok: true, provider, removed, scopes: removedScopes }, message);
    return 0;
  }
}
