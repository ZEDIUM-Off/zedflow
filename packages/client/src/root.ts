import type { RootTarget, RunFilter, RunInfo, StartRequest, ZedflowClient } from './endpoint.ts';
import type { MachineClient, RootClient, RunCatalog } from './machine-client.ts';

type Filter = Omit<RunFilter, 'rootId'>;
type Start = Pick<StartRequest, 'input' | 'requestId'>;
type Definition = MachineClient<Start, RunInfo, Omit<Filter, 'machineId'>>;

const catalog = (
  host: ZedflowClient,
  rootId: string,
  machineId?: string,
): RunCatalog<RunInfo, Filter> => ({
  get: async (runId) => {
    const run = await host.read({ rootId, runId });
    return machineId === undefined || run.machineId === machineId ? run : undefined;
  },
  list: async (filter) =>
    host.runs({ ...filter, rootId, ...(machineId === undefined ? {} : { machineId }) }),
});

/** Bind a root and its definitions to the same underlying host capabilities. */
export const rootClient = async (
  host: ZedflowClient,
  { rootId }: RootTarget,
): Promise<RootClient<Definition, RunInfo, Filter>> => {
  const definitions = await host.machines({ rootId });
  const machines = definitions.map((metadata) => {
    const machineId = metadata.id;
    const start = host.start?.bind(host);
    const machine: Definition = {
      metadata,
      runs: catalog(host, rootId, machineId),
      ...(start ? { start: (input: Start) => start({ ...input, rootId, machineId }) } : {}),
    };
    return [machineId, machine] as const;
  });
  return { id: rootId, machines: Object.fromEntries(machines), runs: catalog(host, rootId) };
};
