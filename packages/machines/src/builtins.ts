import { agentMachine, agentPackage } from './agent.ts';

export type BuiltinMachinePackage = typeof agentPackage;

export interface BuiltinMachineDescriptor {
  readonly id: string;
  readonly version: string;
  readonly description: string;
  readonly packageName: string;
  readonly machine: typeof agentMachine;
  readonly machinePackage: BuiltinMachinePackage;
}

const BUILTIN_MACHINES: readonly BuiltinMachineDescriptor[] = Object.freeze([
  Object.freeze({
    id: agentPackage.id,
    version: agentPackage.version,
    description: agentPackage.description,
    packageName: '@zf/machines/agent',
    machine: agentMachine,
    machinePackage: agentPackage,
  }),
]);

export const listBuiltinMachines = (): readonly BuiltinMachineDescriptor[] => [...BUILTIN_MACHINES];

export const getBuiltinMachine = (id: string): BuiltinMachineDescriptor | undefined =>
  BUILTIN_MACHINES.find((entry) => entry.id === id);
