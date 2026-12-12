import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vite-plus/test';

const runNode = promisify(execFile);
const processSource = `
import { DurableRunner, openFsBackend } from '@zf/durable';
import { defineStore } from '@zf/kit';
import { setup } from 'xstate';
const [mode, runsDir] = process.argv.slice(2);
const counter = defineStore({
  context: () => {
    if (mode === 'resume') throw new Error('Store was reseeded on wakeup');
    return { count: 2 };
  },
  on: { add: (context, event) => ({ count: context.count + event.by }) },
});
const owner = setup({ actors: { counter } }).createMachine({
  id: 'process-store-owner',
  invoke: { id: 'counter', src: 'counter' },
  on: { ADD: ({ event }, enq) => { enq.sendTo('counter', { type: 'add', by: event.by }); } },
});
const runner = await DurableRunner.open(openFsBackend(runsDir));
if (mode === 'start') await runner.start({ runId: 'owner', logic: owner });
else await runner.resume('owner', owner);
const result = await runner.send('owner', owner, { type: 'ADD', by: mode === 'start' ? 5 : 3 });
console.log(JSON.stringify({ count: result.snapshot.children.counter.getSnapshot().context.count }));
`;

test('store survives a complete Node process exit and restart from the owner checkpoint', async () => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts/store-process-'));
  try {
    const sourceFile = join(root, 'owner.mjs');
    const runsDir = join(root, 'runs');
    await writeFile(sourceFile, processSource);
    const initial = await runNode(process.execPath, [sourceFile, 'start', runsDir], {
      env: { ...process.env, TMPDIR: join(process.cwd(), '.artifacts/tmp') },
      timeout: 15000,
    });
    expect(JSON.parse(initial.stdout)).toEqual({ count: 7 });
    expect(initial.stderr).toBe('');
    const resumed = await runNode(process.execPath, [sourceFile, 'resume', runsDir], {
      env: { ...process.env, TMPDIR: join(process.cwd(), '.artifacts/tmp') },
      timeout: 15000,
    });
    expect(JSON.parse(resumed.stdout)).toEqual({ count: 10 });
    expect(resumed.stderr).toBe('');
    expect(
      JSON.parse(await readFile(join(runsDir, 'owner/checkpoint.json'), 'utf8')),
    ).toMatchObject({
      checkpoint: {
        snapshot: { children: { counter: { snapshot: { context: { count: 10 } } } } },
      },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
