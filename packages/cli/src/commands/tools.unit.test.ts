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
  test('lists builtin tools with replay policy in JSON and human output', async () => {
    const jsonRun = await makeContext(true);
    const cmd = new ToolsCommand();

    expect(await cmd.execute(jsonRun.ctx, parseCliArgs(['tools', 'list', '--json']))).toBe(0);
    const payload = JSON.parse(jsonRun.out.join('')) as {
      tools: { name: string; scope: string; replay: string }[];
    };
    expect(
      payload.tools.some(
        (tool) => tool.name === 'read' && tool.scope === 'builtin' && tool.replay === 'safe',
      ),
    ).toBe(true);
    expect(
      payload.tools.some(
        (tool) => tool.name === 'bash' && tool.scope === 'builtin' && tool.replay === 'unsafe',
      ),
    ).toBe(true);

    const humanRun = await makeContext(false);
    expect(await cmd.execute(humanRun.ctx, parseCliArgs(['tools', 'list']))).toBe(0);
    expect(humanRun.out.join('')).toContain('[builtin, readonly, replay:safe]');
    expect(humanRun.out.join('')).toContain('[builtin, readwrite, replay:unsafe]');

    expect(await cmd.execute(jsonRun.ctx, parseCliArgs(['tools', 'unknown']))).toBe(1);
  });
});
