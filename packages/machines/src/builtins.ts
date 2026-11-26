import { agentPackage } from '@zf/machine-agent';
import { agentTurnPackage } from '@zf/machine-agent-turn';

export type BuiltinMachinePackage = typeof agentPackage | typeof agentTurnPackage;

export interface BuiltinMachineDescriptor {
  readonly id: string;
  readonly version: string;
  readonly description: string;
  readonly packageName: string;
  readonly machinePackage: BuiltinMachinePackage;
}

const BUILTIN_MACHINES: readonly BuiltinMachineDescriptor[] = Object.freeze([
  Object.freeze({
    id: agentPackage.id,
    version: agentPackage.version,
    description: agentPackage.description,
    packageName: '@zf/machine-agent',
    machinePackage: agentPackage,
  }),
  Object.freeze({
    id: agentTurnPackage.id,
    version: agentTurnPackage.version,
    description: agentTurnPackage.description,
    packageName: '@zf/machine-agent-turn',
    machinePackage: agentTurnPackage,
  }),
]);

export const listBuiltinMachines = (): readonly BuiltinMachineDescriptor[] => [...BUILTIN_MACHINES];

export const getBuiltinMachine = (id: string): BuiltinMachineDescriptor | undefined =>
  BUILTIN_MACHINES.find((entry) => entry.id === id);
