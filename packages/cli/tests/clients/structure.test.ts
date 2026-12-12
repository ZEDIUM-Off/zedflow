import { expect, test, onTestFinished } from 'vite-plus/test';
import type { RunUpdate } from '@zf/client';
import { openProject } from '../../src/index.ts';
import { peer, project } from './fixtures.ts';

const config = `
import {defineMachinePackage,defineMachineClient,defineClientQuery} from '@zf/kit';
import {createMachine} from 'xstate';
import {z} from 'zod';
const client=defineMachineClient({id:'counter',version:1,
 snapshot:z.object({status:z.string(), value:z.string(), context:z.object({count:z.number()})}),
 state:s=>s.value,status:s=>s.status,project:s=>({count:s.context.count}),
 queries:{matches:defineClientQuery({maxLimit:4,args:z.strictObject({minimum:z.number()}),
   read:({data},{args})=>({items:data.count>=args.minimum?[data.count]:[]})})},
 events:{ADD:z.strictObject({type:z.literal('ADD'),by:z.number(),note:z.string()})}});
const counter=defineMachinePackage({id:'counter', description:'Counter',client,createLogic:()=>createMachine({
 id:'counter',context:{count:0,private:'marker-hidden',usage:{inputTokens:2,outputTokens:1,totalTokens:3,costUsd:0.03,private:'marker-usage'}},initial:'ready',states:{
 ready:{tags:['editable'],meta:{private:'marker-meta'},on:{ADD:({context,event})=>({context:{count:context.count+event.by},target:'updated'})}},
 updated:{tags:['changed'],on:{AGAIN:{target:'ready'}}}}})});
export default {machines:{counter}};`;
const projectId = 'project';
const machineId = 'counter';

test('optional graph and native activity disclose structural facts without payload, action params, metadata or context', async () => {
  const paths = await project(config);
  const remote = await peer(await openProject({ ...paths, structure: true, machineId }));
  const metadata = await remote.machines({ projectId });
  expect(metadata).toMatchObject([
    { id: machineId, graph: { initial: 'ready', truncated: false }, contract: { id: machineId } },
  ]);
  expect(metadata[0]?.graph?.transitions).toContainEqual({
    event: 'AGAIN',
    source: 'updated',
    target: 'ready',
  });
  const run = await remote.start?.({ projectId, machineId, requestId: 'first' });
  if (!run) {
    throw new Error('No start');
  }
  const target = { projectId, runId: run.runId };
  const before = await remote.read(target);
  expect(before.structure).toMatchObject({
    nodes: ['ready'],
    tags: ['editable'],
    selfUsage: { totalTokens: 3, costUsd: 0.03 },
  });
  const updates: RunUpdate[] = [];
  onTestFinished(await remote.subscribe(target, (event) => updates.push(event)));
  await remote.send?.({
    ...target,
    requestId: 'second',
    event: { type: 'ADD', by: 2, note: 'marker-event' },
  });
  await expect.poll(async () => (await remote.read(target)).status).toBe('waiting');
  const after = await remote.read(target);
  expect(after).toMatchObject({
    structure: { nodes: ['updated'], tags: ['changed'] },
    data: { count: 2 },
  });
  expect(updates.some((u) => u.type === 'activity' && u.event['eventType'] === 'ADD')).toBe(true);
  expect(JSON.stringify({ metadata, updates, before, after })).not.toContain('marker-');
  const local = await openProject({ ...paths, machineId });
  expect((await local.machines({ projectId }))[0]?.graph).toBeUndefined();
  expect((await local.read(target)).structure).toBeUndefined();
});

test('a configured definition validates query filters on a remote peer before applying them', async () => {
  const paths = await project(config);
  const remote = await peer(await openProject({ ...paths, machineId }));
  const run = await remote.start?.({ projectId, machineId, requestId: 'filter' });
  if (!run) {
    throw new Error('No start');
  }
  const target = { projectId, runId: run.runId, name: 'matches', limit: 1 };
  expect(await remote.query?.({ ...target, args: { minimum: 0 } })).toEqual({ items: [0] });
  expect(await remote.query?.({ ...target, args: { minimum: 1 } })).toEqual({ items: [] });
  await expect(
    remote.query?.({ ...target, args: { minimum: 0, unknown: true } }),
  ).rejects.toThrow();
});
