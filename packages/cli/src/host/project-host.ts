import { describeGraph } from '../client/structure.ts';
import type { ZedflowClient } from '@zf/client';
import type { CliContext } from '../commands/context.ts';
import { HostCatalog } from './catalog.ts';
import { HostControls } from './controls.ts';
import { HostExecution } from './execution.ts';
import type { HostClientDefinition, HostRuntimeOptions, ProjectHostOptions } from './options.ts';
import { HostReader } from './reader.ts';
import { scopeRun } from './scope.ts';
import { RunViews } from './views.ts';

/** A trusted local host. Registry entries, never remote paths, select executable logic. */
export const createProjectHost = async (
  ctx: CliContext,
  options: ProjectHostOptions,
): Promise<ZedflowClient> => {
  if (options.projectId.length === 0) {
    throw new Error('A project id is required');
  }
  const catalog = new HostCatalog(options);
  await catalog.initialize(ctx);
  if (options.machineId !== undefined) {
    catalog.machine(options.machineId);
  }
  const definitions = Object.create(null) as Record<string, HostClientDefinition>;
  for (const [id, { env }] of catalog.machines) {
    if (env.client) {
      definitions[id] = env.client;
    }
  }
  return withClients(catalog, {
    ...options,
    definitions: Object.assign(definitions, options.definitions),
  });
};
const withClients = (catalog: HostCatalog, options: HostRuntimeOptions): ZedflowClient => {
  const views = new RunViews(catalog, options);
  const reader = new HostReader(catalog, views, options);
  const execution = new HostExecution(catalog, reader, views, options);
  const controls = new HostControls(catalog, reader, views, options);
  const host = bindHost({ catalog, reader, execution, controls }, options);
  return options.rootRunId === undefined
    ? host
    : scopeRun(host, { projectId: options.projectId, runId: options.rootRunId });
};

interface HostServices {
  readonly catalog: HostCatalog;
  readonly reader: HostReader;
  readonly execution: HostExecution;
  readonly controls: HostControls;
}

const bindHost = (services: HostServices, options: HostRuntimeOptions): ZedflowClient => ({
  projects: async () => [{ id: options.projectId }],
  machines: async (target) => {
    services.catalog.assertProject(target.projectId);
    return [...services.catalog.machines.values()].map(({ entry, env }) => {
      const definition = options.definitions?.[entry.id];
      return {
        id: entry.id,
        description: entry.description,
        ...(options.flags.structure ? describeGraph(env.logic) : {}),
        ...(definition === undefined ? {} : { contract: structuredClone(definition.contract) }),
      };
    });
  },
  runs: (filter) => services.reader.runs(filter),
  read: (target) => services.reader.read(target),
  subscribe: (target, receive) => services.reader.subscribe(target, receive),
  check: (request) => services.controls.check(request),
  query: (query) => services.controls.query(query),
  start: (request) => services.execution.start(request),
  resume: (target) => services.execution.resume(target),
  send: (request) => services.execution.send(request),
});
