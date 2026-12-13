import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  AuthFileStorage,
  createAssistantMessageEventStream,
  createHostAuthContext,
  createProvider,
  LayeredCredentialStore,
  ModelRegistry,
  type Api,
  type AssistantMessage,
  type Model,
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

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

const createOAuthFixture = async (
  initial: OAuthCredential,
  refresh: (cred: OAuthCredential) => Promise<OAuthCredential>,
  toAuth: (cred: OAuthCredential) => Promise<{ apiKey?: string; headers?: Record<string, string> }>,
) => {
  const paths = await makePaths();
  await new AuthFileStorage(paths.authFile('global')).set('demo', initial);
  const model = makeChatModel('demo');
  const store = new LayeredCredentialStore({ paths, env: {} });
  const provider = createProvider({
    id: 'demo',
    models: [model],
    auth: {
      oauth: {
        name: 'Demo OAuth',
        login: async () => {
          throw new Error('unused');
        },
        refresh,
        toAuth,
      },
    },
    api: {
      stream: () => {
        throw new Error('unused');
      },
      streamSimple: () => {
        throw new Error('unused');
      },
    },
  });
  const registry = new ModelRegistry({
    includeBuiltins: false,
    providers: [provider],
    credentials: store.toPiCredentialStore(),
    authContext: createHostAuthContext({}),
  });
  return { model, resolver: new LiveChatCredentials(registry, store) };
};

describe('LiveChatCredentials', () => {
  test('seals fresh OAuth access/refresh tokens and sensitive headers without sealing non-secret headers', async () => {
    const { model, resolver } = await createOAuthFixture(
      { type: 'oauth', access: 'old-access', refresh: 'old-refresh', expires: 1 },
      async () => ({
        type: 'oauth',
        access: 'fresh-access-val',
        refresh: 'fresh-refresh-val',
        expires: Date.now() + 3_600_000,
      }),
      async (cred) => ({
        apiKey: cred.access,
        headers: { Authorization: 'Bearer extra-bearer-tok', 'User-Agent': 'PublicAgent/1.0' },
      }),
    );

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
    const { model, resolver } = await createOAuthFixture(
      { type: 'oauth', access: 'stale-access', refresh: 'secret-refresh-token', expires: 1 },
      async (cred) => {
        throw new Error(`rejected ${cred.refresh}`);
      },
      async (cred) => ({ apiKey: cred.access }),
    );

    const failed = await resolver.resolve({ model });
    expect(failed?.authError?.stopReason).toBe('error');
    expect(failed?.credentials?.sanitizeForTrace(failed.authError?.errorMessage)).not.toContain(
      'secret-refresh-token',
    );

    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const aborted = await resolver.resolve({ model, signal: controller.signal });
    expect(aborted?.authError?.stopReason).toBe('aborted');
  });

  test('supports keyless local providers without apiKey and preserves non-secret headers', async () => {
    const paths = await makePaths();
    const model: Model<'openai-responses'> = {
      ...makeChatModel('local', 'local-chat'),
      headers: { 'X-Client-Label': 'local-dev-header' },
    };
    const seen: Array<{ apiKey: string | undefined; label: string | null | undefined }> = [];
    const store = new LayeredCredentialStore({ paths, env: {} });
    const provider = createProvider({
      id: 'local',
      models: [model],
      auth: { apiKey: { name: 'Local', resolve: async () => ({ auth: {}, source: 'keyless' }) } },
      api: {
        stream: () => {
          throw new Error('unused');
        },
        streamSimple: (target, _ctx, options) => {
          seen.push({ apiKey: options?.apiKey, label: options?.headers?.['X-Client-Label'] });
          const stream = createAssistantMessageEventStream();
          queueMicrotask(() => stream.end(makeReply(target, 'hello local-dev-header')));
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
    const caller = new PiModelCaller({
      registry,
      resolveCredentials: (request) => resolver.resolve(request),
    });

    const result = await caller.call({
      modelRef: 'local/local-chat',
      request: {
        systemPrompt: '',
        messages: [{ role: 'user', content: 'hi', timestamp: Date.now() }],
        tools: [],
        provenance: [],
      },
    });
    expect(result.text).toBe('hello local-dev-header');
    expect(seen).toEqual([{ apiKey: undefined, label: 'local-dev-header' }]);
  });
});
