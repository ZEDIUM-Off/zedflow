import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createFakeKitActors, type KitActors } from '@zf/kit';
import { describe, expect, test } from 'vite-plus/test';
import { Command } from '../../src/index.ts';

const workspace = async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'model-config-'));
  const cwd = join(root, 'project');
  const globalDir = join(root, 'global');
  await Promise.all([mkdir(cwd), mkdir(globalDir)]);
  await writeFile(
    join(globalDir, 'zedflow.config.ts'),
    `export default {
    defaultModel:'local/global', modelCatalog:{providers:['local']},
    machineConfigs:{agent:{defaultModel:'local/global-agent'}}
  };`,
  );
  await writeFile(
    join(cwd, 'zedflow.config.ts'),
    `export default {
    defaultModel:'local/project',
    machineConfigs:{agent:{defaultModel:'local/agent', autoStop:true,
      modelCatalog:{disabled:['local/disabled']}}}
  };`,
  );
  await mkdir(join(cwd, '.zedflow'), { recursive: true });
  await writeFile(
    join(cwd, '.zedflow', 'models.json'),
    JSON.stringify({
      providers: {
        local: {
          authHeader: false,
          models: [
            { id: 'global' },
            { id: 'global-agent' },
            { id: 'project' },
            { id: 'agent' },
            { id: 'cli' },
            { id: 'disabled' },
          ],
        },
      },
    }),
  );
  return { root, cwd, globalDir };
};

const run = async (
  ws: { cwd: string; globalDir: string },
  args: readonly string[],
  actors: KitActors,
) => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const command = new Command({
    ...ws,
    env: {},
    kitActors: actors,
    stdout: {
      write: (chunk) => {
        stdout.push(chunk);
      },
    },
    stderr: {
      write: (chunk) => {
        stderr.push(chunk);
      },
    },
  });
  const code = await command.run(args);
  return { code, stdout: stdout.join(''), stderr: stderr.join('') };
};

describe('CLI model configuration binding', () => {
  test('machine project default wins over global defaults; explicit --model remains overridable', async () => {
    const ws = await workspace();
    try {
      const fake = createFakeKitActors({ modelResponses: [{ text: 'scoped' }] });
      expect(
        await run(ws, ['run', 'agent', '--ephemeral', '--prompt', 'hello', '--json'], fake.actors),
      ).toMatchObject({ code: 0, stderr: '' });
      expect(fake.modelCaller.calls[0]?.modelRef).toBe('local/agent');
      const explicit = createFakeKitActors({ modelResponses: [{ text: 'explicit' }] });
      expect(
        await run(
          ws,
          ['run', 'agent', '--ephemeral', '--prompt', 'hello', '--model', 'local/cli', '--json'],
          explicit.actors,
        ),
      ).toMatchObject({ code: 0, stderr: '' });
      expect(explicit.modelCaller.calls[0]?.modelRef).toEqual({ provider: 'local', id: 'cli' });
    } finally {
      await rm(ws.root, { recursive: true, force: true });
    }
  });

  test('unknown or disabled CLI model never reaches even an overridden fake model actor', async () => {
    const ws = await workspace();
    try {
      for (const model of ['local/disabled', 'local/missing']) {
        const fake = createFakeKitActors({ modelResponses: [{ text: 'must not run' }] });
        const result = await run(
          ws,
          ['run', 'agent', '--ephemeral', '--prompt', 'hello', '--model', model, '--json'],
          fake.actors,
        );
        expect(result.code).toBe(1);
        expect(`${result.stdout}${result.stderr}`).toContain('disabled');
        expect(fake.modelCaller.calls).toHaveLength(0);
      }
    } finally {
      await rm(ws.root, { recursive: true, force: true });
    }
  });
});

test('CLI defaults preserve an explicit derivative model and cannot widen definition restrictions', async () => {
  const ws = await workspace();
  try {
    await writeFile(
      join(ws.cwd, 'zedflow.config.ts'),
      `
      import { agentMachine } from '@zf/machines/agent';
      export default {
        defaultModel: 'local/global',
        machines: { custom: agentMachine.configure({
          model: 'local/project', modelSelection: 'fixed',
          modelCatalog: { models: ['local/project', 'local/cli'] }
        }) },
        machineConfigs: { custom: { autoStop: true, modelSelection: 'selectable',
          modelCatalog: { models: ['local/project', 'local/cli', 'local/disabled'] } } }
      };
    `,
    );
    const fake = createFakeKitActors({ modelResponses: [{ text: 'explicit definition' }] });
    expect(
      await run(ws, ['run', 'custom', '--ephemeral', '--prompt', 'hello', '--json'], fake.actors),
    ).toMatchObject({ code: 0, stderr: '' });
    expect(fake.modelCaller.calls.map((call) => call.modelRef)).toEqual(['local/project']);
    const explicit = createFakeKitActors({ modelResponses: [{ text: 'CLI explicit' }] });
    expect(
      await run(
        ws,
        ['run', 'custom', '--ephemeral', '--prompt', 'hello', '--model', 'local/cli', '--json'],
        explicit.actors,
      ),
    ).toMatchObject({ code: 0, stderr: '' });
    expect(explicit.modelCaller.calls[0]?.modelRef).toEqual({ provider: 'local', id: 'cli' });
    const denied = createFakeKitActors();
    const result = await run(
      ws,
      ['run', 'custom', '--ephemeral', '--prompt', 'hello', '--model', 'local/disabled', '--json'],
      denied.actors,
    );
    expect(result.code).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('disabled');
    expect(denied.modelCaller.calls).toHaveLength(0);
  } finally {
    await rm(ws.root, { recursive: true, force: true });
  }
});

test('global catalog remains restrictive when project and CLI request broader allowlists', async () => {
  const ws = await workspace();
  try {
    await writeFile(
      join(ws.globalDir, 'zedflow.config.ts'),
      `export default {
      modelCatalog: { models: ['local/agent'], disabled: ['local/disabled'] }
    };`,
    );
    const fake = createFakeKitActors();
    const result = await run(
      ws,
      [
        'run',
        'agent',
        '--ephemeral',
        '--prompt',
        'hello',
        '--model',
        'local/cli',
        '--config',
        JSON.stringify({
          modelCatalog: { models: ['local/agent', 'local/cli'], disabled: [] },
        }),
        '--json',
      ],
      fake.actors,
    );
    expect(result.code).toBe(1);
    expect(`${result.stdout}${result.stderr}`).toContain('disabled');
    expect(fake.modelCaller.calls).toHaveLength(0);
  } finally {
    await rm(ws.root, { recursive: true, force: true });
  }
});
