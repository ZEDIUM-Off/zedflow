import {
  createCodingTools,
  createReadOnlyTools,
  type ToolsOptions,
} from '@earendil-works/pi-coding-agent';

export type BuiltinToolName = 'read' | 'edit' | 'write' | 'bash' | 'grep' | 'find' | 'ls';

export type BuiltinToolPreset = 'coding' | 'readonly' | 'all';

export type BuiltinTool = ReturnType<typeof createCodingTools>[number];

const CODING_TOOL_NAMES: readonly BuiltinToolName[] = ['read', 'bash', 'edit', 'write'];

const READONLY_TOOL_NAMES: readonly BuiltinToolName[] = ['read', 'grep', 'find', 'ls'];

const ALL_BUILTIN_TOOL_NAMES: readonly BuiltinToolName[] = [
  'read',
  'edit',
  'write',
  'bash',
  'grep',
  'find',
  'ls',
];

const BUILTIN_NAME_SET = new Set<string>(ALL_BUILTIN_TOOL_NAMES);

export const listBuiltinToolNames = (): readonly BuiltinToolName[] => [...ALL_BUILTIN_TOOL_NAMES];

export const isBuiltinToolName = (name: string): name is BuiltinToolName =>
  BUILTIN_NAME_SET.has(name);

export const getPresetToolNames = (preset: BuiltinToolPreset): readonly BuiltinToolName[] => {
  if (preset === 'coding') {
    return [...CODING_TOOL_NAMES];
  }
  if (preset === 'readonly') {
    return [...READONLY_TOOL_NAMES];
  }
  return [...ALL_BUILTIN_TOOL_NAMES];
};

export const createAllTools = (cwd: string, options?: ToolsOptions): BuiltinTool[] => {
  const byName = new Map<string, BuiltinTool>();
  const combined = [...createCodingTools(cwd, options), ...createReadOnlyTools(cwd, options)];
  for (const tool of combined) {
    if (!byName.has(tool.name)) {
      byName.set(tool.name, tool);
    }
  }
  return [...byName.values()];
};

export const createBuiltinToolSet = (
  cwd: string,
  preset: BuiltinToolPreset = 'coding',
  options?: ToolsOptions,
): BuiltinTool[] => {
  if (preset === 'coding') {
    return createCodingTools(cwd, options);
  }
  if (preset === 'readonly') {
    return createReadOnlyTools(cwd, options);
  }
  return createAllTools(cwd, options);
};
