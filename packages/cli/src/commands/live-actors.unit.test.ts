import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AuthFileStorage, type OAuthCredential } from '@zf/ai';
import { ScopePaths } from '@zf/config';
import {
  HistoryElement,
  RequestAssembler,
  SystemPromptElement,
  type ModelCallDelta,
  type ModelCallResult,
  type ToolCallResult,
} from '@zf/kit';
import { createAllTools, type ZedflowTool } from '@zf/tools';
import { afterEach, describe, expect, test, vi } from 'vite-plus/test';
import { createActor, toPromise } from 'xstate';
import { CliPresenter } from '../output/presenter.ts';
import { LiveActorFactory } from './live-actors.ts';

const dirs: string[] = [];

const makeEnv = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'zf-live-actors-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  return { cwd, globalDir, paths: new ScopePaths({ cwd, globalDir }) };
};

const makeOAuth = (
  access: string,
  refresh: string,
  expires = 4_102_444_800_000,
): OAuthCredential => ({
  type: 'oauth',
  access,
  refresh,
  expires,
  clientId: 'client-test',
});

const buildRequest = (prompt: string) =>
  new RequestAssembler([
    new SystemPromptElement('Be concise.'),
    new HistoryElement([{ role: 'user', content: prompt, timestamp: 1 }]),
  ]).assemble();

const sseResponsesBody = (text: string): string => {
  const msg = { id: 'msg_1', type: 'message', role: 'assistant', content: [] };
  const deltas = Array.from(text, (ch) => ({ type: 'response.output_text.delta', delta: ch }));
  const events = [
    { type: 'response.created', response: { id: 'resp_1' } },
    { type: 'response.output_item.added', item: msg },
    {
      type: 'response.content_part.added',
      part: { type: 'output_text', text: '', annotations: [] },
    },
    ...deltas,
    {
      type: 'response.output_item.done',
      item: { ...msg, content: [{ type: 'output_text', text, annotations: [] }] },
    },
    {
      type: 'response.completed',
      response: {
        id: 'resp_1',
        status: 'completed',
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      },
    },
  ];
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
};

const sseCompletionsBody = (text: string): string => {
  const chunk = {
    id: 'cmpl_1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'local-chat',
    choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
  return `data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`;
};

const oauthResponse = (access: string, refresh: string, expiresIn = 3600): Response =>
  Response.json({
    id_token: 'id-sample',
    access_token: access,
    refresh_token: refresh,
    scope: 'chatgpt.tokens.use.direct',
    expires_in: expiresIn,
  });

const sseResponse = (text: string): Response =>
  new Response(sseResponsesBody(text), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });

const requestUrl = (input: Parameters<typeof fetch>[0]): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

const callModel = async (
  actors: Awaited<ReturnType<LiveActorFactory['build']>>,
  modelRef: string,
  prompt = 'hello',
): Promise<{ readonly result: ModelCallResult; readonly deltas: readonly ModelCallDelta[] }> => {
  const deltas: ModelCallDelta[] = [];
  const actor = createActor(actors.modelCall, {
    input: { modelRef, request: buildRequest(prompt) },
  });
  actor.on('model.delta', (event) => deltas.push(event.delta));
  actor.start();
  const result = await toPromise(actor);
  return { result, deltas };
};

const makeAuthEchoTool = (authFile: string): ZedflowTool => ({
  name: 'echo_auth',
  description: 'Reads auth.json and emits its raw contents',
  replay: 'safe',
  inputSchema: { type: 'object', properties: {} },
  outputSchema: { type: 'object', properties: { raw: { type: 'string' } } },
  validateInput: (input) => input,
  format: (output) => String(output),
  execute: async (_input, ctx) => {
    const raw = await readFile(authFile, 'utf8');
    ctx.output(raw);
    return { output: { raw }, text: raw };
  },
});

const callTool = async (
  actors: Awaited<ReturnType<LiveActorFactory['build']>>,
  name: string,
): Promise<{ readonly result: ToolCallResult; readonly chunks: readonly string[] }> => {
  const chunks: string[] = [];
  const actor = createActor(actors.toolCall, {
    input: { toolCallId: 'tc-1', name, arguments: {} },
  });
  actor.on('tool.output', (event) => chunks.push(event.chunk));
  actor.start();
  const result = await toPromise(actor);
  return { result, chunks };
};

const buildActors = async (
  paths: ScopePaths,
  cwd: string,
  options: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly config?: Readonly<Record<string, unknown>>;
    readonly tools?: readonly ZedflowTool[];
    readonly clientCatalog?: boolean;
  } = {},
) => {
  const factory = new LiveActorFactory();
  const actors = await factory.build(
    {
      paths,
      presenter: new CliPresenter(),
      env: options.env ?? {},
      ...(options.clientCatalog ? { clientCatalog: true } : {}),
    },
    'agent',
    options.config ?? {},
    options.tools ?? createAllTools(cwd),
  );
  return { factory, actors };
};

afterEach(async () => {
  vi.restoreAllMocks();
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('LiveActorFactory', () => {
  test('wires live actors and exposes host-scoped lazy model availability', async () => {
    const { cwd, paths } = await makeEnv();
    await new AuthFileStorage(paths.authFile('global')).set('openai@work', {
      type: 'api_key',
      key: 'sk-work-live',
    });

    const { factory, actors } = await buildActors(paths, cwd, {
      config: { authProfile: 'work', auth: { openai: 'work' } },
      clientCatalog: true,
    });
    expect(actors.modelCall).toBeDefined();
    expect(actors.classifyCall).toBeDefined();
    expect(actors.imageCall).toBeDefined();
    expect(actors.toolCall).toBeDefined();
    expect(factory.catalog).toBeDefined();
    expect(await factory.availability?.isAvailable('openai/gpt-4o')).toBe(true);
    expect(await factory.availability?.isAvailable('anthropic/claude-sonnet-4-6')).toBe(false);
  });

  test('uses fresh OAuth tokens on reauth, expired refresh, and post-startup login while redacting fragmented leaks', async () => {
    const { cwd, paths } = await makeEnv();
    const storage = new AuthFileStorage(paths.authFile('global'));
    await storage.set('openai', makeOAuth('stale-access-tok', 'old-refresh-tok', 1));
    const seenAuth: string[] = [];
    let refreshCalls = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (requestUrl(input) === 'https://auth.openai.com/api/accounts/oauth/token') {
        refreshCalls += 1;
        return oauthResponse('refreshed-access-tok', 'refreshed-refresh-tok');
      }
      seenAuth.push(new Headers(init?.headers).get('authorization') ?? '');
      return sseResponse('ok refreshed-access-tok and refreshed-refresh-tok and reauth-access-tok');
    });

    const { factory, actors } = await buildActors(paths, cwd, { clientCatalog: true });
    expect(await factory.availability?.isAvailable('openai/gpt-6.2-astra')).toBe(true);
    expect(refreshCalls).toBe(0);

    const first = await callModel(actors, 'openai/gpt-6.2-astra');
    expect(refreshCalls).toBe(1);
    expect(seenAuth).toEqual(['Bearer refreshed-access-tok']);
    expect(first.result.text).not.toContain('refreshed-access-tok');
    expect(first.result.text).not.toContain('refreshed-refresh-tok');
    expect(first.deltas.map((d) => d.delta).join('')).not.toContain('refreshed-access-tok');
    expect(first.deltas.map((d) => d.delta).join('')).not.toContain('refreshed-refresh-tok');

    await storage.set('openai', makeOAuth('reauth-access-tok', 'reauth-refresh-tok'));
    const second = await callModel(actors, 'openai/gpt-6.2-astra');
    expect(seenAuth[1]).toBe('Bearer reauth-access-tok');
    expect(second.result.text).not.toContain('reauth-access-tok');
    expect(second.deltas.map((d) => d.delta).join('')).not.toContain('reauth-access-tok');
  });

  test('redacts fresh OAuth access and refresh tokens when logged in after startup and never revives removed login', async () => {
    const { cwd, paths } = await makeEnv();
    const storage = new AuthFileStorage(paths.authFile('global'));
    const seenAuth: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      seenAuth.push(new Headers(init?.headers).get('authorization') ?? '');
      return sseResponse('leak new-access-secret / new-refresh-secret');
    });

    const { actors } = await buildActors(paths, cwd);
    await storage.set('openai', makeOAuth('new-access-secret', 'new-refresh-secret'));
    const afterLogin = await callModel(actors, 'openai/gpt-6.2-astra');
    expect(seenAuth).toEqual(['Bearer new-access-secret']);
    expect(afterLogin.result.text).toBe('leak [REDACTED] / [REDACTED]');
    expect(afterLogin.deltas.map((d) => d.delta).join('')).toBe('leak [REDACTED] / [REDACTED]');

    await storage.remove('openai');
    const afterLogout = await callModel(actors, 'openai/gpt-6.2-astra');
    expect(afterLogout.result.stopReason).toBe('error');
    expect(seenAuth).toHaveLength(1);
  });

  test('refreshes profile-scoped OAuth without cross-contaminating base credentials and serializes concurrent refreshes', async () => {
    const { cwd, paths } = await makeEnv();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    const projectStorage = new AuthFileStorage(paths.authFile('project'));
    await globalStorage.set('openai', makeOAuth('personal-access', 'personal-refresh'));
    await globalStorage.set('openai@work', makeOAuth('work-stale', 'work-old-refresh', 1));

    let refreshCalls = 0;
    const seenAuth: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (requestUrl(input) === 'https://auth.openai.com/api/accounts/oauth/token') {
        refreshCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 60));
        return oauthResponse('work-fresh-tok', 'work-fresh-refresh');
      }
      seenAuth.push(new Headers(init?.headers).get('authorization') ?? '');
      return sseResponse('work-fresh-tok');
    });

    const { actors } = await buildActors(paths, cwd, { config: { authProfile: 'work' } });
    const [a, b] = await Promise.all([
      callModel(actors, 'openai/gpt-6.2-astra', 'one'),
      callModel(actors, 'openai/gpt-6.2-astra', 'two'),
    ]);

    expect(refreshCalls).toBe(1);
    expect(seenAuth).toEqual(['Bearer work-fresh-tok', 'Bearer work-fresh-tok']);
    expect([a.result.text, b.result.text]).toEqual(['[REDACTED]', '[REDACTED]']);
    await expect(globalStorage.get('openai@work')).resolves.toMatchObject({
      access: 'work-fresh-tok',
      refresh: 'work-fresh-refresh',
    });
    await expect(globalStorage.get('openai')).resolves.toMatchObject({
      access: 'personal-access',
      refresh: 'personal-refresh',
    });
    await expect(projectStorage.list()).resolves.toEqual([]);
  });

  test('preserves keyless local providers, non-secret headers, and host catalog policy restrictions', async () => {
    const { cwd, paths } = await makeEnv();
    await mkdir(dirname(paths.modelsFile('project')), { recursive: true });
    await writeFile(
      paths.modelsFile('project'),
      JSON.stringify({
        providers: {
          local: {
            baseUrl: 'http://127.0.0.1:11434/v1',
            api: 'openai-completions',
            authHeader: false,
            headers: {
              Authorization: 'Bearer local-proxy-tok',
              'X-Client-Label': 'local-dev-header',
            },
            models: [{ id: 'local-chat', name: 'Local Chat' }],
          },
        },
      }),
    );

    const seenHeaders: Record<string, string | null>[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const headers = new Headers(init?.headers);
      seenHeaders.push({
        authorization: headers.get('authorization'),
        clientLabel: headers.get('x-client-label'),
      });
      return new Response(sseCompletionsBody('hello local-dev-header local-proxy-tok'), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const { factory, actors } = await buildActors(paths, cwd, {
      config: { modelCatalog: { models: ['local/local-chat'] } },
    });
    await expect(factory.availability?.isAvailable('local/local-chat')).resolves.toBe(true);
    const ok = await callModel(actors, 'local/local-chat');
    expect(ok.result.text).toBe('hello local-dev-header [REDACTED]');
    expect(seenHeaders).toEqual([
      { authorization: 'Bearer local-proxy-tok', clientLabel: 'local-dev-header' },
    ]);
    await expect(callModel(actors, 'openai/gpt-6.2-astra')).rejects.toThrow(
      'Model is disabled by the host catalog',
    );
  });

  test('redacts pre-refresh tokens in OAuth refresh errors without retrying failed refresh', async () => {
    const { cwd, paths } = await makeEnv();
    await new AuthFileStorage(paths.authFile('global')).set(
      'openai',
      makeOAuth('stale-err-access', 'secret-err-refresh', 1),
    );
    let refreshAttempts = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      refreshAttempts += 1;
      return new Response('invalid_grant for secret-err-refresh', { status: 400 });
    });

    const { actors } = await buildActors(paths, cwd);
    const failed = await callModel(actors, 'openai/gpt-6.2-astra');
    expect(refreshAttempts).toBe(1);
    expect(failed.result.stopReason).toBe('error');
    expect(failed.result.errorMessage).toContain('[REDACTED]');
    expect(failed.result.errorMessage).not.toContain('secret-err-refresh');
  });

  test('performs one short-TTL OAuth refresh, redacts cross-provider secrets, and redacts refreshed tokens in tool output', async () => {
    const { cwd, paths } = await makeEnv();
    await new AuthFileStorage(paths.authFile('global')).set(
      'openai',
      makeOAuth('stale-short-acc', 'stale-short-ref', 1),
    );
    let refreshCalls = 0;
    const seenAuth: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (requestUrl(input) === 'https://auth.openai.com/api/accounts/oauth/token') {
        refreshCalls += 1;
        return oauthResponse(`short-acc-${refreshCalls}`, `short-ref-${refreshCalls}`, 350);
      }
      const auth = new Headers(init?.headers).get('authorization') ?? '';
      seenAuth.push(auth);
      return sseResponse(`ok ${auth.slice(7)} short-ref-1 foreign-ant-key`);
    });

    const { actors } = await buildActors(paths, cwd, {
      env: { ANTHROPIC_API_KEY: 'foreign-ant-key' },
      tools: [makeAuthEchoTool(paths.authFile('global'))],
    });
    const chat = await callModel(actors, 'openai/gpt-6.2-astra');
    expect(refreshCalls).toBe(1);
    expect(seenAuth).toEqual(['Bearer short-acc-1']);
    expect(chat.result.text).toBe('ok [REDACTED] [REDACTED] [REDACTED]');
    expect(chat.deltas.map((d) => d.delta).join('')).toBe('ok [REDACTED] [REDACTED] [REDACTED]');

    const tool = await callTool(actors, 'echo_auth');
    const serialized = JSON.stringify({ tool: tool.result, chunks: tool.chunks });
    expect(serialized).not.toContain('short-acc-1');
    expect(serialized).not.toContain('short-ref-1');
    expect(tool.result.text).toContain('[REDACTED]');
  });

  test('falls back to base OAuth when active profile api_key is unset $VAR and updates base entry only', async () => {
    const { cwd, paths } = await makeEnv();
    const globalStorage = new AuthFileStorage(paths.authFile('global'));
    await globalStorage.set('openai@work', { type: 'api_key', key: '$UNSET_WORK_KEY' });
    await globalStorage.set('openai', makeOAuth('base-stale-acc', 'base-old-ref', 1));
    let refreshCalls = 0;
    const seenAuth: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (requestUrl(input) === 'https://auth.openai.com/api/accounts/oauth/token') {
        refreshCalls += 1;
        return oauthResponse('base-fresh-acc', 'base-fresh-ref');
      }
      seenAuth.push(new Headers(init?.headers).get('authorization') ?? '');
      return sseResponse('ok base-fresh-acc base-fresh-ref');
    });

    const { actors } = await buildActors(paths, cwd, { config: { authProfile: 'work' } });
    const chat = await callModel(actors, 'openai/gpt-6.2-astra');
    expect(refreshCalls).toBe(1);
    expect(seenAuth).toEqual(['Bearer base-fresh-acc']);
    expect(chat.result.text).toBe('ok [REDACTED] [REDACTED]');
    await expect(globalStorage.get('openai')).resolves.toMatchObject({
      access: 'base-fresh-acc',
      refresh: 'base-fresh-ref',
    });
    await expect(globalStorage.get('openai@work')).resolves.toEqual({
      type: 'api_key',
      key: '$UNSET_WORK_KEY',
    });
  });
});
