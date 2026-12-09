import type { ZedflowTool } from '@zf/tools';
import { type AnyActorLogic, StateMachine } from 'xstate';
import { isRecord } from '../loader/ts-loader.ts';

export const readMachineTools = (logic: AnyActorLogic): readonly ZedflowTool[] => {
  const tools: unknown = isRecord(logic) ? logic['tools'] : undefined;
  return Array.isArray(tools) ? tools.filter(isZedflowTool) : [];
};

const isZedflowTool = (value: unknown): value is ZedflowTool =>
  isRecord(value) && typeof value['name'] === 'string' && typeof value['execute'] === 'function';

export const collectMachineTools = (
  logic: AnyActorLogic,
  visited: Set<AnyActorLogic> = new Set(),
): readonly ZedflowTool[] => {
  if (visited.has(logic)) {
    return [];
  }
  visited.add(logic);
  const children = logic instanceof StateMachine ? Object.values(logic.sources.actors) : [];
  const tools = [
    ...readMachineTools(logic),
    ...children.flatMap((child) => collectMachineTools(child, visited)),
  ];
  return selectMachineTools(tools, undefined);
};

export const selectMachineTools = (
  tools: readonly ZedflowTool[],
  raw: string | undefined,
): readonly ZedflowTool[] => {
  const byName = new Map<string, ZedflowTool>();
  for (const tool of tools) {
    const existing = byName.get(tool.name);
    if (existing !== undefined && existing !== tool) {
      throw new Error(`Conflicting declared tools named "${tool.name}": different tool instances`);
    }
    byName.set(tool.name, tool);
  }
  if (raw === undefined) {
    return [...byName.values()];
  }
  const names = raw
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  return names.map((name) => {
    const tool = byName.get(name);
    if (tool === undefined) {
      throw new Error(`Unknown declared tool "${name}" in --tools`);
    }
    return tool;
  });
};
