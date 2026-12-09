import {
  createCodingTools as piCoding,
  createReadOnlyTools as piReadonly,
  type ToolsOptions,
} from '@earendil-works/pi-coding-agent';
import type { ZedflowTool } from '../custom/define-tool.ts';
import { normalizeBuiltin } from './builtin-adapter.ts';
import type { BuiltinToolPreset } from './builtin-policy.ts';

export const createCodingTools = (cwd: string, options?: ToolsOptions): readonly ZedflowTool[] =>
  piCoding(cwd, options).map(normalizeBuiltin);

export const createReadOnlyTools = (cwd: string, options?: ToolsOptions): readonly ZedflowTool[] =>
  piReadonly(cwd, options).map(normalizeBuiltin);

export const createAllTools = (cwd: string, options?: ToolsOptions): readonly ZedflowTool[] => {
  const tools = [...createCodingTools(cwd, options), ...createReadOnlyTools(cwd, options)];
  return [...new Map(tools.map((tool) => [tool.name, tool])).values()];
};

export const createBuiltinToolSet = (
  preset: BuiltinToolPreset,
  cwd: string,
  options?: ToolsOptions,
): readonly ZedflowTool[] => {
  if (preset === 'coding') {
    return createCodingTools(cwd, options);
  }
  return preset === 'readonly' ? createReadOnlyTools(cwd, options) : createAllTools(cwd, options);
};
