import type { ProjectTarget, RunFilter, RunInfo, StartRequest, ZedflowClient } from './endpoint.ts';
import type { MachineClient, ProjectClient, RunCatalog } from './machine-client.ts';

type Filter = Omit<RunFilter, 'projectId'>;
type Start = Pick<StartRequest, 'input' | 'requestId'>;
type Definition = MachineClient<Start, RunInfo, Omit<Filter, 'machineId'>>;

const catalog = (
  host: ZedflowClient,
  projectId: string,
  machineId?: string,
): RunCatalog<RunInfo, Filter> => ({
  get: async (runId) => {
    const run = await host.read({ projectId, runId });
    return machineId === undefined || run.machineId === machineId ? run : undefined;
  },
  list: async (filter) =>
    host.runs({ ...filter, projectId, ...(machineId === undefined ? {} : { machineId }) }),
});

/** Bind a project and its definitions to the same underlying host capabilities. */
export const projectClient = async (
  host: ZedflowClient,
  { projectId }: ProjectTarget,
): Promise<ProjectClient<Definition, RunInfo, Filter>> => {
  const definitions = await host.machines({ projectId });
  const machines = definitions.map((metadata) => {
    const machineId = metadata.id;
    const start = host.start?.bind(host);
    const machine: Definition = {
      metadata,
      runs: catalog(host, projectId, machineId),
      ...(start ? { start: (input: Start) => start({ ...input, projectId, machineId }) } : {}),
    };
    return [machineId, machine] as const;
  });
  return { id: projectId, machines: Object.fromEntries(machines), runs: catalog(host, projectId) };
};
