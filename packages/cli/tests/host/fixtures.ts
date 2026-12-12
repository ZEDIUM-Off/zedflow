import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ScopePaths } from '@zf/config';
import type { ClientDefinition, RunInfo, ZedflowClient } from '@zf/client';
import { createFakeKitActors, type KitActors } from '@zf/kit';
import { parseCliArgs } from '../../src/args/parser.ts';
import { CliPresenter } from '../../src/output/presenter.ts';
import type { CliContext } from '../../src/commands/context.ts';
import { createProjectHost, type ProjectHostOptions } from '../../src/host/index.ts';

const roots: string[] = [];
export const counterSource = `
import { createMachine } from 'xstate';
const counter = createMachine({
  id: 'counter', initial: 'open', context: { count: 0, secret: 'private-context' },
  states: { open: { on: {
    ADD: ({ context }) => ({ context: { ...context, count: context.count + 1 } }),
    DENY: ({ reject }) => reject([{ type: 'denied', secret: 'private-rejection' }]),
    STOP: () => ({ target: 'done' })
  } }, done: { type: 'final' } }
});
export default { machines: { counter } };
`;

export const counterDefinition: ClientDefinition = {
  contract: {
    id: 'counter',
    version: 1,
    events: { ADD: {}, DENY: {}, STOP: {} },
    queries: ['count'],
  },
  project: (snapshot) => ({ count: countFrom(snapshot) }),
  parseEvent: (input) => {
    if (
      typeof input !== 'object' ||
      input === null ||
      !('type' in input) ||
      !['ADD', 'DENY', 'STOP'].includes(String(input.type)) ||
      Object.keys(input).length !== 1
    ) {
      throw new Error('Invalid public event');
    }
    return { type: String(input.type) };
  },
  query: (snapshot) => ({ items: [countFrom(snapshot)] }),
};

const countFrom = (snapshot: unknown): number => {
  if (
    typeof snapshot === 'object' &&
    snapshot !== null &&
    'context' in snapshot &&
    typeof snapshot.context === 'object' &&
    snapshot.context !== null &&
    'count' in snapshot.context
  ) {
    return Number(snapshot.context.count);
  }
  return 0;
};

interface FixtureOptions {
  readonly source?: string;
  readonly definitions?: Readonly<Record<string, ClientDefinition>>;
  readonly actors?: Partial<KitActors>;
}

interface Fixture {
  readonly ctx: CliContext;
  readonly hostOptions: ProjectHostOptions;
  readonly host: ZedflowClient;
}

export const fixture = async (options: FixtureOptions = {}): Promise<Fixture> => {
  const root = await mkdtemp(join(process.cwd(), '.artifacts', 'host-test-'));
  roots.push(root);
  const paths = new ScopePaths({ cwd: join(root, 'project'), globalDir: join(root, 'global') });
  await mkdir(paths.cwd, { recursive: true });
  await mkdir(paths.globalDir, { recursive: true });
  await writeFile(paths.configFile('project'), options.source ?? counterSource);
  const ctx = {
    paths,
    presenter: new CliPresenter(),
    env: {},
    kitActors: options.actors ?? createFakeKitActors().actors,
  };
  const hostOptions = {
    projectId: 'project',
    flags: parseCliArgs(['run']).flags,
    definitions: options.definitions ?? { counter: counterDefinition },
  };
  return { ctx, hostOptions, host: await createProjectHost(ctx, hostOptions) };
};

export const cleanup = async (): Promise<void> => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
};

export const requireRun = (run: RunInfo | undefined): RunInfo => {
  if (run === undefined) {
    throw new Error('Missing run capability');
  }
  return run;
};
