import type { Credential, CredentialInfo } from '@earendil-works/pi-ai';
import { formatAuthKey, parseAuthKey } from './credential-key.ts';
import type { ParsedAuthKey } from './credential-key.ts';
import type { AuthValueResolver } from './value-resolver.ts';

export type AuthScope = 'env' | 'project' | 'global';

export interface AuthResolutionContext {
  readonly machineId?: string;
  readonly defaultProfile?: string;
  readonly providerProfiles: Readonly<Record<string, string>>;
}

export interface ResolvedCredential {
  readonly credential: Credential;
  readonly scope: AuthScope;
  readonly source: string;
  readonly key?: string;
  readonly profile?: string;
  readonly machineId?: string;
}

export interface CredentialStatusEntry {
  readonly key: string;
  readonly providerId: string;
  readonly profile?: string;
  readonly machineId?: string;
  readonly type: Credential['type'];
  readonly scope: AuthScope;
  readonly source: string;
}

const DEFAULT_ENV_VARS: Readonly<Record<string, readonly string[]>> = {
  anthropic: ['ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY'],
  groq: ['GROQ_API_KEY'],
  xai: ['XAI_API_KEY'],
  mistral: ['MISTRAL_API_KEY'],
  deepseek: ['DEEPSEEK_API_KEY'],
};

export const candidateEnvVars = (
  providerId: string,
  envVarMap: Readonly<Record<string, readonly string[]>>,
): readonly string[] => {
  const mapped = envVarMap[providerId] ?? DEFAULT_ENV_VARS[providerId];
  if (mapped !== undefined) {
    return mapped;
  }
  return [`${providerId.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}_API_KEY`];
};

export const resolveEnvCredential = (
  providerId: string,
  env: Readonly<Record<string, string | undefined>>,
  envVarMap: Readonly<Record<string, readonly string[]>>,
): ResolvedCredential | undefined => {
  for (const varName of candidateEnvVars(providerId, envVarMap)) {
    const value = env[varName];
    if (value !== undefined && value.length > 0) {
      return {
        credential: { type: 'api_key', key: value },
        scope: 'env',
        source: varName,
        key: providerId,
      };
    }
  }
  return undefined;
};

export const collectEnvStatusEntries = (
  env: Readonly<Record<string, string | undefined>>,
  envVarMap: Readonly<Record<string, readonly string[]>>,
  storedBaseIds: readonly string[],
): readonly CredentialStatusEntry[] => {
  const candidates = new Set([
    ...Object.keys(DEFAULT_ENV_VARS),
    ...Object.keys(envVarMap),
    ...storedBaseIds,
  ]);
  const entries: CredentialStatusEntry[] = [];
  for (const providerId of candidates) {
    const resolved = resolveEnvCredential(providerId, env, envVarMap);
    if (resolved !== undefined) {
      entries.push({
        key: providerId,
        providerId,
        type: resolved.credential.type,
        scope: 'env',
        source: resolved.source,
      });
    }
  }
  return entries;
};

const buildApiKeyCredential = (
  key: string | undefined,
  env: Record<string, string>,
): Credential => ({
  type: 'api_key',
  ...(key !== undefined ? { key } : {}),
  ...(Object.keys(env).length > 0 ? { env } : {}),
});

export const resolveStoredCredential = async (
  entry: Credential,
  resolver: AuthValueResolver,
  signal: AbortSignal | undefined,
): Promise<Credential | undefined> => {
  if (entry.type === 'oauth') {
    return entry;
  }
  const key = entry.key !== undefined ? await resolver.resolve(entry.key, signal) : undefined;
  const env = entry.env !== undefined ? await resolver.resolveRecord(entry.env, signal) : {};
  if (entry.key !== undefined && key === undefined && Object.keys(env).length === 0) {
    return undefined;
  }
  return buildApiKeyCredential(key, env);
};

export const contextCandidateKeys = (
  providerId: string,
  context: AuthResolutionContext,
): readonly ParsedAuthKey[] => {
  const candidates: ParsedAuthKey[] = [];
  const profile = context.providerProfiles[providerId] ?? context.defaultProfile;
  if (profile !== undefined) {
    candidates.push(parseAuthKey(formatAuthKey(providerId, { profile })));
  }
  if (context.machineId !== undefined) {
    candidates.push(parseAuthKey(formatAuthKey(providerId, { machineId: context.machineId })));
  }
  return candidates;
};

const entryContextPriority = (
  entry: CredentialStatusEntry,
  context: AuthResolutionContext,
): number | undefined => {
  if (entry.profile !== undefined) {
    const selected = context.providerProfiles[entry.providerId] ?? context.defaultProfile;
    return selected === entry.profile ? 3 : undefined;
  }
  if (entry.machineId !== undefined) {
    return context.machineId === entry.machineId ? 2 : undefined;
  }
  return entry.scope === 'env' ? 1 : 0;
};

export const selectContextCredentials = (
  entries: readonly CredentialStatusEntry[],
  context: AuthResolutionContext,
): readonly CredentialInfo[] => {
  const best = new Map<string, { readonly priority: number; readonly info: CredentialInfo }>();
  for (const entry of entries) {
    const priority = entryContextPriority(entry, context);
    const current = best.get(entry.providerId);
    if (priority !== undefined && (current === undefined || priority > current.priority)) {
      best.set(entry.providerId, {
        priority,
        info: { providerId: entry.providerId, type: entry.type },
      });
    }
  }
  return [...best.values()]
    .map((item) => item.info)
    .sort((left, right) => left.providerId.localeCompare(right.providerId));
};
