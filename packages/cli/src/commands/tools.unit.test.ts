import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { parseCliArgs } from '../args/parser.ts';
import { CliPresenter } from '../output/presenter.ts';
import { ToolsCommand } from './tools.ts';

const dirs: string[] = [];

const makeContext = async (json: boolean) => {
  const root = await mkdtemp(join(tmpdir(), 'zf-tools-cmd-'));
  dirs.push(root);
  const cwd = join(root, 'proj');
  const globalDir = join(root, 'global');
  await mkdir(cwd, { recursive: true });
  await mkdir(globalDir, { recursive: true });
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    ctx: {
      paths: new ScopePaths({ cwd, globalDir }),
      presenter: new CliPresenter({
        stdout: { write: (chunk) => out.push(chunk) },
        stderr: { write: (chunk) => err.push(chunk) },
        json,
      }),
      env: {},
    },
  };
};

afterEach(async () => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('ToolsCommand', () => {
  test('lists builtin tools in JSON mode and rejects invalid subcommands', async () => {
    const { out, ctx } = await makeContext(true);
    const cmd = new ToolsCommand();

    expect(await cmd.execute(ctx, parseCliArgs(['tools', 'list', '--json']))).toBe(0);
    const payload = JSON.parse(out.join('')) as { tools: { name: string; scope: string }[] };
    expect(payload.tools.some((tool) => tool.name === 'read' && tool.scope === 'builtin')).toBe(
      true,
    );

    expect(await cmd.execute(ctx, parseCliArgs(['tools', 'unknown']))).toBe(1);
  });
});
