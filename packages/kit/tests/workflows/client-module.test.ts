import { createActor, toPromise } from 'xstate';
import type { RunView, ZedflowClient } from '@zf/client';
import { codeCall, createProjectModule } from '@zf/kit';
import { test, expect, vi } from 'vite-plus/test';

const current: RunView = {
  projectId: 'p',
  runId: 'child',
  machineId: 'test',
  status: 'waiting',
  live: false,
  interactive: true,
  state: 'ready',
  version: 4,
  data: {},
  events: ['GO'],
};
const execute = async (zedflow: object, body: string) =>
  toPromise(
    createActor(codeCall.configure({ modules: { zedflow } }), {
      input: {
        toolCallId: 'test',
        name: 'codemode',
        arguments: { source: `import {zedflow} from 'zf:sdk';\n${body}` },
      },
    }).start(),
  );

test('a typed meta-agent reads only public views and sends only deliberately granted events', async () => {
  const read = vi.fn(async () => current);
  const send = vi.fn(async () => ({ status: 'applied' as const, persisted: true }));
  const host: ZedflowClient = {
    projects: async () => [],
    machines: async () => [],
    runs: async () => ({ items: [current] }),
    read,
    send,
    subscribe: async () => () => {},
  };
  const restricted = createProjectModule(host, { projectId: 'p', runIds: ['child'] });
  const allowed = createProjectModule(host, {
    projectId: 'p',
    runIds: ['child'],
    commands: { child: ['GO'] },
  });
  const invalid = await execute(allowed, `return zedflow.runs.read({runId: 1});`);
  expect(invalid.ok).toBe(false);
  expect(read).not.toHaveBeenCalled();
  const result = await execute(
    restricted,
    `const first=(await zedflow.runs.list({limit:1})).items[0]; if(!first)throw Error('missing');return (await zedflow.runs.read({runId:first.runId})).state;`,
  );
  expect(result.output, result.error).toEqual('ready');
  const command = `return zedflow.runs.send({runId:'child',requestId:'one',event:{type:'GO'}});`;
  expect((await execute(restricted, command)).ok).toBe(false);
  expect((await execute(allowed, command.replace('child', 'parent'))).ok).toBe(false);
  expect((await execute(allowed, command.replace('GO', 'OTHER'))).ok).toBe(false);
  expect(send).not.toHaveBeenCalled();
  const applied = await execute(allowed, command);
  expect(applied.output, applied.error).toEqual({ status: 'applied', persisted: true });
  expect(send).toHaveBeenCalledWith({
    projectId: 'p',
    runId: 'child',
    requestId: 'one',
    event: { type: 'GO' },
  });
});

test('enforces the read scope before observation, queries and sends even with a broader command grant', async () => {
  const read = vi.fn(async () => current);
  const send = vi.fn(async () => ({ status: 'applied' as const, persisted: true }));
  const query = vi.fn(async () => ({ items: [1] }));
  const subscribe = vi.fn(async () => () => {});
  const host: ZedflowClient = {
    projects: async () => [],
    machines: async () => [],
    runs: async () => ({ items: [current, { ...current, runId: 'outside' }] }),
    read,
    send,
    subscribe,
    query,
  };
  const module = createProjectModule(host, {
    projectId: 'p',
    runIds: ['child'],
    commands: { outside: ['GO'] },
  });
  const result = await execute(
    module,
    `return (await zedflow.runs.list({limit:5})).items.map(item=>item.runId);`,
  );
  expect(result.output, result.error).toEqual(['child']);
  for (const body of [
    "read({runId:'outside'})",
    "waitFor({runId:'outside',status:'done',timeoutMs:100})",
    "changes({runId:'outside',limit:1})",
    "send({runId:'outside',event:{type:'GO'},requestId:'k'})",
  ]) {
    expect((await execute(module, `return zedflow.runs.${body};`)).ok).toBe(false);
  }
  for (const spy of [read, send, subscribe, query]) {
    expect(spy).not.toHaveBeenCalled();
  }
  expect(
    (await execute(module, `return zedflow.runs.changes({runId:'child',limit:1,after:'cursor'});`))
      .output,
  ).toEqual({ items: [1] });
  expect(query).toHaveBeenCalledWith({
    projectId: 'p',
    runId: 'child',
    name: 'changes',
    limit: 1,
    cursor: 'cursor',
  });
});
