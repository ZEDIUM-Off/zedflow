import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AuthFileStorage,
  CredentialBarrier,
  createAssistantMessageEventStream,
  createHostAuthContext,
  createProvider,
  LayeredCredentialStore,
  ModelRegistry,
  type Api,
  type AssistantMessage,
  type Model,
  type ModelAuth,
  type OAuthCredential,
} from '@zf/ai';
import { ScopePaths } from '@zf/config';
import { PiModelCaller } from '@zf/kit';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { LiveChatCredentials } from './live-chat-credentials.ts';

const dirs: string[] = [];

const makePaths = async (): Promise<ScopePaths> => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-live-creds-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  return new ScopePaths({ cwd, globalDir });
};

const makeChatModel = (provider: string, id = 'chat-1'): Model<'openai-responses'> => ({
  id,
  name: id,
  api: 'openai-responses',
  provider,
  baseUrl: 'https://example.invalid/v1',
  reasoning: false,
  input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 128_000,
  maxTokens: 4_096,
});

const makeReply = (target: Model<Api>, text: string): AssistantMessage => ({
  role: 'assistant',
  content: [{ type: 'text', text }],
  api: target.api,
  provider: target.provider,
  model: target.id,
  usage: {
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 2,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  },
  stopReason: 'stop',
  timestamp: Date.now(),
});

const emptyRequest = () => ({
  systemPrompt: '',
  messages: [{ role: 'user' as const, content: 'hi', timestamp: Date.now() }],
  tools: [],
  provenance: [],
});

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

interface OAuthFixtureOptions {
  readonly initial?: OAuthCredential;
  readonly refresh: (cred: OAuthCredential) => Promise<OAuthCredential>;
  readonly toAuth: (cred: OAuthCredential) => Promise<ModelAuth>;
  readonly shared?: CredentialBarrier;
  readonly onStream?: (
    target: Model<Api>,
    options: { apiKey?: string; headers?: Record<string, string | null> } | undefined,
  ) => string;
}

const createOAuthFixture = async (options: OAuthFixtureOptions) => {
  const paths = await makePaths();
  const storage = new AuthFileStorage(paths.authFile('global'));
  if (options.initial !== undefined) {
    await storage.set('demo', options.initial);
  }
  const model = makeChatModel('demo');
  const store = new LayeredCredentialStore({ paths, env: {} });
  const shared = options.shared ?? new CredentialBarrier();
  const provider = createProvider({
    id: 'demo',
    models: [model],
    auth: {
      oauth: {
        name: 'Demo OAuth',
        login: async () => {
          throw new Error('unused');
        },
        refresh: options.refresh,
        toAuth: options.toAuth,
      },
    },
    api: {
      stream: () => {
        throw new Error('unused');
      },
      streamSimple: (target, _ctx, streamOptions) => {
        const text = options.onStream?.(target, streamOptions) ?? 'ok';
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => stream.end(makeReply(target, text)));
        return stream;
      },
    },
  });
  const registry = new ModelRegistry({
    includeBuiltins: false,
    providers: [provider],
    credentials: store.toPiCredentialStore(),
    authContext: createHostAuthContext({}),
  });
  const resolver = new LiveChatCredentials(registry, store, shared);
  return { model, registry, storage, shared, resolver };
};

describe('LiveChatCredentials', () => {
  test('seals fresh OAuth access/refresh tokens and sensitive headers without sealing non-secret headers', async () => {
    const { model, resolver } = await createOAuthFixture({
      initial: { type: 'oauth', access: 'old-access', refresh: 'old-refresh', expires: 1 },
      refresh: async () => ({
        type: 'oauth',
        access: 'fresh-access-val',
        refresh: 'fresh-refresh-val',
        expires: Date.now() + 3_600_000,
      }),
      toAuth: async (cred) => ({
        apiKey: cred.access,
        headers: { Authorization: 'Bearer extra-bearer-tok', 'User-Agent': 'PublicAgent/1.0' },
      }),
    });

    const snapshot = await resolver.resolve({ model });
    expect(snapshot?.authOverrides).toBeUndefined();
    expect(snapshot?.authError).toBeUndefined();
    expect(
      snapshot?.credentials?.sanitizeForTrace(
        'fresh-access-val fresh-refresh-val extra-bearer-tok PublicAgent/1.0',
      ),
    ).toBe('[REDACTED] [REDACTED] [REDACTED] PublicAgent/1.0');
  });

  test('captures refresh errors with pre-refresh secrets sealed for redaction and respects AbortSignal', async () => {
    const { model, resolver } = await createOAuthFixture({
      initial: {
        type: 'oauth',
        access: 'stale-access',
        refresh: 'secret-refresh-token',
        expires: 1,
      },
      refresh: async (cred) => {
        throw new Error(`rejected ${cred.refresh}`);
      },
      toAuth: async (cred) => ({ apiKey: cred.access }),
    });

    const failed = await resolver.resolve({ model });
    expect(failed?.authError?.stopReason).toBe('error');
    expect(failed?.authError?.errorMessage).not.toContain('secret-refresh-token');

    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const aborted = await resolver.resolve({ model, signal: controller.signal });
    expect(aborted?.authError?.stopReason).toBe('aborted');
  });

  interface SeenKeylessCall {
    readonly apiKey: string | undefined;
    readonly label: string | null | undefined;
    readonly env: Readonly<Record<string, string | undefined>> | undefined;
  }

  const createKeylessFixture = async () => {
    const paths = await makePaths();
    const model: Model<'openai-responses'> = {
      ...makeChatModel('local', 'local-chat'),
      headers: { 'X-Client-Label': 'local-dev-header' },
    };
    const seen: SeenKeylessCall[] = [];
    const store = new LayeredCredentialStore({ paths, env: {} });
    const provider = createProvider({
      id: 'local',
      models: [model],
      auth: {
        apiKey: {
          name: 'Local',
          resolve: async () => ({
            auth: {},
            env: { REGION: 'eu-west-1', SERVICE_TOKEN: 'env-secret-1' },
            source: 'keyless',
          }),
        },
      },
      api: {
        stream: () => {
          throw new Error('unused');
        },
        streamSimple: (target, _ctx, opts) => {
          seen.push({
            apiKey: opts?.apiKey,
            label: opts?.headers?.['X-Client-Label'],
            env: opts?.env,
          });
          const stream = createAssistantMessageEventStream();
          queueMicrotask(() =>
            stream.end(makeReply(target, 'hello local-dev-header eu-west-1 env-secret-1')),
          );
          return stream;
        },
      },
    });
    const registry = new ModelRegistry({
      includeBuiltins: false,
      providers: [provider],
      credentials: store.toPiCredentialStore(),
      authContext: createHostAuthContext({}),
    });
    const resolver = new LiveChatCredentials(registry, store);
    const caller = new PiModelCaller({ registry, resolveCredentials: (r) => resolver.resolve(r) });
    return { caller, seen };
  };

  test('supports keyless local providers without apiKey and preserves non-secret headers and env', async () => {
    const { caller, seen } = await createKeylessFixture();
    const result = await caller.call({ modelRef: 'local/local-chat', request: emptyRequest() });
    expect(result.text).toBe('hello local-dev-header eu-west-1 [REDACTED]');
    expect(seen).toEqual([
      {
        apiKey: undefined,
        label: 'local-dev-header',
        env: { REGION: 'eu-west-1', SERVICE_TOKEN: 'env-secret-1' },
      },
    ]);
  });

  test('binds single short-TTL refresh to snapshot streamTarget without mutating shared provider', async () => {
    let refreshes = 0;
    const seen: Array<{
      baseUrl: string;
      apiKey: string | undefined;
      meta: string | null | undefined;
    }> = [];
    const { registry, resolver } = await createOAuthFixture({
      initial: { type: 'oauth', access: 'stale-acc', refresh: 'stale-ref', expires: 1 },
      refresh: async () => {
        refreshes += 1;
        return {
          type: 'oauth',
          access: `short-acc-${refreshes}`,
          refresh: `short-ref-${refreshes}`,
          expires: Date.now() + 10_000,
        };
      },
      toAuth: async (cred) => ({
        apiKey: cred.access,
        baseUrl: 'https://snapshot.invalid/v1',
        headers: { 'X-Auth-Meta': 'meta-ok' },
      }),
      onStream: (target, opts) => {
        seen.push({
          baseUrl: target.baseUrl,
          apiKey: opts?.apiKey,
          meta: opts?.headers?.['X-Auth-Meta'],
        });
        return `ok ${opts?.apiKey} short-ref-1`;
      },
    });
    const originalAuth = registry.getProvider('demo')?.auth;
    const caller = new PiModelCaller({
      registry,
      resolveCredentials: (request) => resolver.resolve(request),
    });

    const result = await caller.call({ modelRef: 'demo/chat-1', request: emptyRequest() });
    expect(refreshes).toBe(1);
    expect(seen).toEqual([
      { baseUrl: 'https://snapshot.invalid/v1', apiKey: 'short-acc-1', meta: 'meta-ok' },
    ]);
    expect(result.text).toBe('ok [REDACTED] [REDACTED]');
    expect(registry.getProvider('demo')?.auth).toBe(originalAuth);
  });

  test('keeps undefined auth unavailable on snapshot streamTarget even after later login', async () => {
    const { model, storage, resolver } = await createOAuthFixture({
      refresh: async () => {
        throw new Error('should not refresh');
      },
      toAuth: async (cred) => ({ apiKey: cred.access }),
    });

    const snapshot = await resolver.resolve({ model });
    expect(snapshot?.authError).toBeUndefined();
    expect(snapshot?.streamTarget).toBeDefined();

    await storage.set('demo', {
      type: 'oauth',
      access: 'late-login-acc',
      refresh: 'late-login-ref',
      expires: Date.now() + 3_600_000,
    });
    const msg = await snapshot?.streamTarget
      ?.streamSimple(model, { messages: [{ role: 'user', content: 'hi', timestamp: 1 }] })
      .result();
    expect(msg?.stopReason).toBe('error');
    expect(msg?.errorMessage).toContain('Provider is not configured');
  });

  test('shares bounded slots for cross-provider redaction and isolates concurrent snapshots', async () => {
    const shared = new CredentialBarrier();
    shared.seal('anthropic', { apiKey: 'foreign-ant-key' });
    const { model, storage, resolver } = await createOAuthFixture({
      initial: {
        type: 'oauth',
        access: 'acc-1',
        refresh: 'ref-1',
        expires: Date.now() + 3_600_000,
      },
      refresh: async (cred) => cred,
      toAuth: async (cred) => ({ apiKey: cred.access }),
      shared,
    });

    const snap1 = await resolver.resolve({ model });
    await storage.set('demo', {
      type: 'oauth',
      access: 'acc-2',
      refresh: 'ref-2',
      expires: Date.now() + 3_600_000,
    });
    const snap2 = await resolver.resolve({ model });

    expect(snap1?.credentials?.sanitizeForTrace('foreign-ant-key acc-1 ref-1')).toBe(
      '[REDACTED] [REDACTED] [REDACTED]',
    );
    expect(snap2?.credentials?.sanitizeForTrace('foreign-ant-key acc-2 ref-2')).toBe(
      '[REDACTED] [REDACTED] [REDACTED]',
    );
    expect(shared.sanitizeForTrace('foreign-ant-key acc-2 ref-2')).toBe(
      '[REDACTED] [REDACTED] [REDACTED]',
    );
  });

  test('seals persisted post-refresh tokens into shared and snapshot barriers when toAuth throws', async () => {
    const { model, shared, resolver } = await createOAuthFixture({
      initial: { type: 'oauth', access: 'old-acc', refresh: 'old-ref', expires: 1 },
      refresh: async () => ({
        type: 'oauth',
        access: 'persisted-acc',
        refresh: 'persisted-ref',
        expires: Date.now() + 3_600_000,
      }),
      toAuth: async (cred) => {
        throw new Error(`toAuth rejected ${cred.access} and ${cred.refresh}`);
      },
    });

    const failed = await resolver.resolve({ model });
    expect(failed?.authError?.stopReason).toBe('error');
    expect(failed?.authError?.errorMessage).not.toContain('persisted-acc');
    expect(failed?.authError?.errorMessage).not.toContain('persisted-ref');
    expect(shared.sanitizeForTrace('persisted-acc persisted-ref')).toBe('[REDACTED] [REDACTED]');
  });
});
