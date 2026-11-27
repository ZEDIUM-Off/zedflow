import { type CredentialStatusEntry, LayeredCredentialStore } from '@zf/ai';
import {
  ConfigResolver,
  type DiskScope,
  JsonConfigLoader,
  parseSettingsFile,
  type SettingsFile,
} from '@zf/config';
import { z } from 'zod';
import type { CliContext } from './context.ts';

export interface AuthTargetFlags {
  readonly profile?: string;
  readonly machineId?: string;
}

export interface AuthStatusEntry {
  readonly key: string;
  readonly provider: string;
  readonly profile?: string;
  readonly machineId?: string;
  readonly type: string;
  readonly scope: string;
  readonly source: string;
}

export interface AuthStatusReport {
  readonly machineId?: string;
  readonly profile?: string;
  readonly providers: readonly AuthStatusEntry[];
  readonly effective?: readonly AuthStatusEntry[];
}

const looseConfigSchema = z.record(z.string(), z.unknown());

const toStatusEntry = (entry: CredentialStatusEntry): AuthStatusEntry => ({
  key: entry.key,
  provider: entry.providerId,
  ...(entry.profile !== undefined ? { profile: entry.profile } : {}),
  ...(entry.machineId !== undefined ? { machineId: entry.machineId } : {}),
  type: entry.type,
  scope: entry.scope,
  source: entry.source,
});

const formatEntryLine = (entry: AuthStatusEntry): string =>
  `${entry.key}  ${entry.type}  (${entry.scope}: ${entry.source})`;

export const formatAuthStatusHuman = (report: AuthStatusReport): string => {
  const base =
    report.providers.length === 0
      ? 'No credentials configured.'
      : report.providers.map(formatEntryLine).join('\n');
  if (report.effective === undefined) {
    return base;
  }
  const label = report.machineId ?? report.profile;
  const heading = label !== undefined ? `Effective (${label}):` : 'Effective:';
  const lines =
    report.effective.length === 0
      ? '  (none)'
      : report.effective.map((item) => `  ${formatEntryLine(item)}`).join('\n');
  return `${base}\n\n${heading}\n${lines}`;
};

const readProviderProfiles = (rawAuth: unknown): Readonly<Record<string, string>> | undefined => {
  if (typeof rawAuth !== 'object' || rawAuth === null || Array.isArray(rawAuth)) {
    return undefined;
  }
  const providerProfiles: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawAuth)) {
    if (typeof v === 'string') {
      providerProfiles[k] = v;
    }
  }
  return Object.keys(providerProfiles).length > 0 ? providerProfiles : undefined;
};

export const readAuthBindings = (
  config: Readonly<Record<string, unknown>>,
): {
  readonly defaultProfile?: string;
  readonly providerProfiles?: Readonly<Record<string, string>>;
} => {
  const defaultProfile =
    typeof config['authProfile'] === 'string' ? config['authProfile'] : undefined;
  const providerProfiles = readProviderProfiles(config['auth']);
  return {
    ...(defaultProfile !== undefined ? { defaultProfile } : {}),
    ...(providerProfiles !== undefined ? { providerProfiles } : {}),
  };
};

const toEffectiveEntry = (
  providerId: string,
  type: string,
  match: Awaited<ReturnType<LayeredCredentialStore['resolveWithProvenance']>>,
): AuthStatusEntry => {
  if (match === undefined) {
    return { key: providerId, provider: providerId, type, scope: 'unknown', source: '' };
  }
  return {
    key: match.key ?? providerId,
    provider: providerId,
    ...(match.profile !== undefined ? { profile: match.profile } : {}),
    ...(match.machineId !== undefined ? { machineId: match.machineId } : {}),
    type,
    scope: match.scope,
    source: match.source,
  };
};

const resolveEffectiveEntries = async (
  store: LayeredCredentialStore,
): Promise<readonly AuthStatusEntry[]> => {
  const resolvedList: AuthStatusEntry[] = [];
  for (const info of await store.list()) {
    const match = await store.resolveWithProvenance(info.providerId);
    resolvedList.push(toEffectiveEntry(info.providerId, info.type, match));
  }
  return resolvedList;
};

export class AuthStatusInspector {
  readonly #loader = new JsonConfigLoader();
  readonly #resolver = new ConfigResolver();

  public async inspect(ctx: CliContext, target: AuthTargetFlags): Promise<AuthStatusReport> {
    const store = await this.#buildStore(ctx, target);
    const providers = (await store.listEntries()).map(toStatusEntry);
    const hasContext = target.machineId !== undefined || target.profile !== undefined;
    const effective = hasContext ? await resolveEffectiveEntries(store) : undefined;
    return {
      ...(target.machineId !== undefined ? { machineId: target.machineId } : {}),
      ...(target.profile !== undefined ? { profile: target.profile } : {}),
      providers,
      ...(effective !== undefined ? { effective } : {}),
    };
  }

  async #buildStore(ctx: CliContext, target: AuthTargetFlags): Promise<LayeredCredentialStore> {
    if (target.machineId === undefined) {
      return new LayeredCredentialStore({
        paths: ctx.paths,
        env: ctx.env,
        ...(target.profile !== undefined ? { defaultProfile: target.profile } : {}),
      });
    }
    const config = await this.#resolveMachineConfig(ctx, target.machineId);
    return new LayeredCredentialStore({
      paths: ctx.paths,
      env: ctx.env,
      machineId: target.machineId,
      ...readAuthBindings(config),
    });
  }

  async #resolveMachineConfig(
    ctx: CliContext,
    machineId: string,
  ): Promise<Readonly<Record<string, unknown>>> {
    const globalFile = ctx.paths.settingsFile('global');
    const projectFile = ctx.paths.settingsFile('project');
    const globalSettings = await this.#readSettings(globalFile, 'global');
    const projectSettings = await this.#readSettings(projectFile, 'project');
    return this.#resolver.resolve({
      schema: looseConfigSchema,
      machineId,
      globalSettings,
      globalSource: globalFile,
      projectSettings,
      projectSource: projectFile,
    }).value;
  }

  async #readSettings(file: string, scope: DiskScope): Promise<SettingsFile | undefined> {
    const raw = await this.#loader.readOptionalJson(file, scope);
    return raw !== undefined ? parseSettingsFile(raw, { file, scope }) : undefined;
  }
}
