import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { createAllTools } from '../pi/builtin.ts';
import { defineTool } from './define-tool.ts';
import { ToolRegistry } from './registry.ts';

const makeTool = (name: string, tag: string) =>
  defineTool({
    name,
    description: `${name} from ${tag}`,
    schema: z.object({}),
    tags: [tag],
    run: () => tag,
  });

describe('ToolRegistry', () => {
  test('resolves deterministic precedence machine > project > global > builtin regardless of registration order', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('deploy', 'machine'), 'machine');
    registry.register(makeTool('deploy', 'project'), 'project');
    registry.register(makeTool('deploy', 'global'), 'global');
    registry.register(makeTool('deploy', 'builtin'), 'builtin');

    expect(registry.get('deploy')?.description).toBe('deploy from machine');
    expect(registry.getScope('deploy')).toBe('machine');
    expect(registry.has('deploy')).toBe(true);
    expect(registry.has('unknown')).toBe(false);
  });

  test('allows higher or equal scopes to override lower scopes', () => {
    const registry = new ToolRegistry([{ tool: makeTool('lint', 'builtin'), scope: 'builtin' }]);
    expect(registry.getScope('lint')).toBe('builtin');

    registry.register(makeTool('lint', 'global'), 'global');
    expect(registry.get('lint')?.description).toBe('lint from global');
    expect(registry.getScope('lint')).toBe('global');

    registry.register(makeTool('lint', 'project-v1'), 'project');
    registry.register(makeTool('lint', 'project-v2'), 'project');
    expect(registry.get('lint')?.description).toBe('lint from project-v2');
    expect(registry.getScope('lint')).toBe('project');
  });

  test('lists registered tools deterministically sorted by name', () => {
    const registry = new ToolRegistry();
    registry.register(makeTool('zebra', 'project'), 'project');
    registry.register(makeTool('alpha', 'global'), 'global');
    registry.register(makeTool('middle', 'machine'), 'machine');

    expect(registry.list().map((tool) => tool.name)).toEqual(['alpha', 'middle', 'zebra']);
  });

  test('registers builtin Pi tools and selects via policy modifiers', () => {
    const registry = new ToolRegistry();
    registry.registerMany(createAllTools(process.cwd()), 'builtin');
    registry.register(makeTool('myTool', 'project'), 'project');

    const selected = registry.select(['coding', '-bash', '+myTool']);
    expect(selected.map((tool) => tool.name)).toEqual(['read', 'edit', 'write', 'myTool']);
  });
});
