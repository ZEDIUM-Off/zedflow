import { randomUUID } from 'node:crypto';
import { Octokit } from 'octokit';
import { CodeArchive, createFakeKitActors, MachineTestHarness, type ModelToolCall } from '@zf/kit';
import { agentMachine } from '@zf/machines/zf-agent';
import { expect, test } from 'vite-plus/test';

const fixture = () => {
  const marker = randomUUID();
  const pages: number[] = [];
  const baseUrl = 'https://unit.invalid';
  const fetch = async (url: string, options: RequestInit) => {
    expect(new Headers(options.headers).get('authorization')).toContain(marker);
    const u = new URL(url);
    expect(u.origin).toBe(baseUrl);
    expect(u.pathname).toBe('/repos/a/b/issues');
    const page = Number(u.searchParams.get('page') ?? 1);
    pages.push(page);
    const headers = new Headers({ 'content-type': 'application/json' });
    if (page === 1) {
      headers.set('link', `<${baseUrl}/repos/a/b/issues?page=2>; rel="next"`);
    }
    return new Response(page === 1 ? '[{"id":9007199254740993}]' : '[{"id":7}]', { headers });
  };
  const github = new Octokit({
    baseUrl,
    auth: marker,
    request: { fetch },
    retry: { enabled: false },
    throttle: { enabled: false },
  });
  return { github, marker, pages };
};

const step = (id: string, args: ModelToolCall['arguments']) => ({
  toolCalls: [{ id, name: 'codemode', arguments: args }],
});

test('an ordinary Octokit instance stays on the host; the model discovers and fixes the contract before two offline pages', async () => {
  const { github, marker, pages } = fixture();
  const archive = new CodeArchive();
  const source = `import {github} from 'zf:sdk';
    const rows=[];for await(const page of github.paginate.iterator(github.rest.issues.listForRepo,{owner:'a',repo:'b',perPage:1})){
      rows.push(...page.data.map(i=>String(i.id)));
    }return rows;`;
  const { actors, modelCaller } = createFakeKitActors({
    modelResponses: [
      step('bad', { source }),
      step('api', { action: 'api', query: 'github.rest.issues.listForRepo' }),
      step('fix', { edits: [{ file: 'main.ts', before: 'perPage', after: 'per_page' }] }),
      { text: 'Done' },
    ],
  });
  const machine = agentMachine.configure({ modules: { github }, archive, autoStop: true });
  const harness = new MachineTestHarness(machine, { actors, input: { prompt: 'fetch' } }).start();
  const output = await harness.waitForDone(30000);
  const messages = modelCaller.calls.map((c) => c.request.messages.at(-1));
  expect(messages[1]).toMatchObject({ isError: true });
  expect(messages[1]?.content).toContain('per_page');
  expect(messages[2]?.content).toContain('github.rest.issues.listForRepo');
  expect(messages[3]?.content).toBe('["9007199254740993","7"]');
  expect(pages).toEqual([1, 2]);
  expect(JSON.stringify(output)).not.toContain(marker);
  expect(archive.read(output.revision ?? '').trace.calls.map((c) => c.name)).toEqual(
    Array(2).fill('github.rest.issues.listForRepo'),
  );
  harness.stop();
}, 35000);
