import { type BuiltinTool, getBuiltinToolReplayPolicy } from '../pi/builtin.ts';
import type { ToolReplayPolicy, ZedflowTool } from './define-tool.ts';
import { selectToolsByPolicy } from './policy.ts';

export type ToolScope = 'builtin' | 'global' | 'project' | 'machine';

export type RegistryTool = BuiltinTool | ZedflowTool;

export interface RegisteredToolRecord {
  readonly tool: RegistryTool;
  readonly scope: ToolScope;
}

const SCOPE_PRECEDENCE: Readonly<Record<ToolScope, number>> = {
  builtin: 0,
  global: 1,
  project: 2,
  machine: 3,
};

export const getToolReplayPolicy = (tool: RegistryTool): ToolReplayPolicy => {
  if ('replay' in tool && (tool.replay === 'safe' || tool.replay === 'unsafe')) {
    return tool.replay;
  }
  return getBuiltinToolReplayPolicy(tool.name);
};

export class ToolRegistry {
  readonly #entries = new Map<string, RegisteredToolRecord>();

  public constructor(initial: readonly RegisteredToolRecord[] = []) {
    for (const entry of initial) {
      this.register(entry.tool, entry.scope);
    }
  }

  public register(tool: RegistryTool, scope: ToolScope = 'project'): void {
    const existing = this.#entries.get(tool.name);
    if (existing !== undefined && SCOPE_PRECEDENCE[existing.scope] > SCOPE_PRECEDENCE[scope]) {
      return;
    }
    this.#entries.set(tool.name, { tool, scope });
  }

  public registerMany(tools: readonly RegistryTool[], scope: ToolScope): void {
    for (const tool of tools) {
      this.register(tool, scope);
    }
  }

  public get(name: string): RegistryTool | undefined {
    return this.#entries.get(name)?.tool;
  }

  public getScope(name: string): ToolScope | undefined {
    return this.#entries.get(name)?.scope;
  }

  public getReplayPolicy(name: string): ToolReplayPolicy {
    const tool = this.get(name);
    return tool !== undefined ? getToolReplayPolicy(tool) : 'unsafe';
  }

  public has(name: string): boolean {
    return this.#entries.has(name);
  }

  public list(): RegistryTool[] {
    return [...this.#entries.values()]
      .map((entry) => entry.tool)
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  public select(selectors: readonly string[]): RegistryTool[] {
    const availableNames = this.list().map((tool) => tool.name);
    const selectedNames = selectToolsByPolicy(availableNames, selectors);
    const selected: RegistryTool[] = [];
    for (const name of selectedNames) {
      const entry = this.#entries.get(name);
      if (entry !== undefined) {
        selected.push(entry.tool);
      }
    }
    return selected;
  }
}
