import { describe, expect, test } from 'vite-plus/test';
import { InlineCodemodeSandbox, loadQuickJSWasm } from '@earendil-works/pi-codemode';
import { assembleBinding } from './binding.ts';
import { bindOctokit } from './octokit.ts';
import type { SdkMethod } from './declarations.ts';

const method: SdkMethod = {
  group: 'issues',
  name: 'listForRepo',
  description: 'List issues in a repository.',
  nativeType: "Octokit['rest']['issues']['listForRepo']",
  keys: ['owner', 'repo', 'page'],
  inputSchema: {
    type: 'object',
    properties: { owner: { type: 'string' }, repo: { type: 'string' }, page: { type: 'number' } },
    required: ['owner', 'repo'],
    additionalProperties: false,
  },
};

const fixture = () => {
  const pages: number[] = [];
  const client = {
    auth: 'host-only',
    request: () => {
      throw new Error('Forbidden');
    },
    rest: {
      issues: {
        listForRepo: async ({ page = 1 }: { page?: number }) => {
          pages.push(page);
          return {
            status: 200,
            url: 'host-only',
            headers: {
              authorization: 'host-only',
              ...(page === 1 ? { link: '<https://unit.invalid/?page=2>; rel="next"' } : {}),
            },
            data: [{ id: 9007199254740993n, title: 'issue' }],
          };
        },
      },
    },
  };
  const surface = bindOctokit('github', client, [method]);
  return {
    pages,
    binding: assembleBinding(surface.declaration, [surface.expression], surface.members, [
      'github',
    ]),
  };
};

const execute = async (body: string) => {
  const { pages, binding } = fixture();
  const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm(), tools: [...binding.calls] });
  try {
    const result = await sandbox.execute(`const {github} = ${binding.expression}; ${body}`);
    return { result, pages };
  } finally {
    await sandbox.close();
  }
};

describe('Octokit JSON binding', () => {
  test('direct calls hide host auth/config/response transport and preserve bigint', async () => {
    const { result, pages } = await execute(
      `const page = await github.rest.issues.listForRepo({owner:'a',repo:'b'}); return {keys:Object.keys(github),pageKeys:Object.keys(page),headers:page.headers,id:String(page.data[0].id),kind:typeof page.data[0].id};`,
    );
    expect(result.ok && result.value).toEqual({
      keys: ['rest', 'paginate'],
      pageKeys: ['status', 'data', 'headers'],
      headers: { link: '<https://unit.invalid/?page=2>; rel="next"' },
      id: '9007199254740993',
      kind: 'bigint',
    });
    expect(pages).toEqual([1]);
    expect(JSON.stringify(result)).not.toContain('host-only');
  });

  test('native-feel iterator is lazy and collects numbered pages', async () => {
    const all = await execute(
      `const rows=[]; for await(const page of github.paginate.iterator(github.rest.issues.listForRepo,{owner:'a',repo:'b'})) rows.push(...page.data.map(row=>String(row.id))); return rows;`,
    );
    expect(all.pages).toEqual([1, 2]);
    expect(all.result.ok && all.result.value).toEqual(['9007199254740993', '9007199254740993']);
    const early = await execute(
      `for await(const page of github.paginate.iterator(github.rest.issues.listForRepo,{owner:'a',repo:'b'})) return String(page.data[0].id);`,
    );
    expect(early.pages).toEqual([1]);
    const collected = await execute(
      `return (await github.paginate(github.rest.issues.listForRepo,{owner:'a',repo:'b'})).map(row=>String(row.id));`,
    );
    expect(collected.result.ok && collected.result.value).toEqual([
      '9007199254740993',
      '9007199254740993',
    ]);
  });

  test('rejects unsafe options, callbacks, unknown parameters, and arbitrary pagination targets before HTTP', async () => {
    for (const body of [
      `return await github.rest.issues.listForRepo({owner:'a',repo:'b',request:{baseUrl:'https://evil.invalid'}});`,
      `return await github.rest.issues.listForRepo({owner:'a',repo:'b',headers:{authorization:'secret'}});`,
      `return await github.rest.issues.listForRepo({owner:'a',repo:'b',perPage:2});`,
      `return await github.rest.issues.listForRepo({owner:'a',repo:'b'},()=>1);`,
      `return await github.paginate(github.rest.issues.listForRepo,{owner:'a',repo:'b'},()=>1);`,
      `for await(const p of github.paginate.iterator('GET /arbitrary',{owner:'a',repo:'b'})) return p;`,
    ]) {
      const { result, pages } = await execute(body);
      expect(result.ok).toBe(false);
      expect(pages).toEqual([]);
    }
  });
});
