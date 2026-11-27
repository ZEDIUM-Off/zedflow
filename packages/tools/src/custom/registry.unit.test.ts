import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import { createAllTools } from '../pi/builtin.ts';
import { defineTool, type ToolReplayPolicy } from './define-tool.ts';
import { getToolReplayPolicy, ToolRegistry } from './registry.ts';

const makeTool = (name: string, tag: string, replay?: ToolReplayPolicy) =>
  defineTool({
    name,
    description: `${name} from ${tag}`,
    schema: z.object({}),
    ...(replay !== undefined ? { replay } : {}),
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

  test('resolves replay policies for builtin, custom, overridden, and unknown tools', () => {
    const registry = new ToolRegistry();
    const builtins = createAllTools(process.cwd());
    registry.registerMany(builtins, 'builtin');
    const safeCustom = makeTool('query_metrics', 'project', 'safe');
    const unsafeCustom = makeTool('send_webhook', 'project');
    registry.register(safeCustom, 'project');
    registry.register(unsafeCustom, 'project');

    const readBuiltin = builtins.find((tool) => tool.name === 'read');
    const bashBuiltin = builtins.find((tool) => tool.name === 'bash');
    expect(readBuiltin).toBeDefined();
    expect(bashBuiltin).toBeDefined();
    if (readBuiltin !== undefined && bashBuiltin !== undefined) {
      expect(getToolReplayPolicy(readBuiltin)).toBe('safe');
      expect(getToolReplayPolicy(bashBuiltin)).toBe('unsafe');
    }
    expect(getToolReplayPolicy(safeCustom)).toBe('safe');
    expect(getToolReplayPolicy(unsafeCustom)).toBe('unsafe');

    expect(registry.getReplayPolicy('read')).toBe('safe');
    expect(registry.getReplayPolicy('grep')).toBe('safe');
    expect(registry.getReplayPolicy('find')).toBe('safe');
    expect(registry.getReplayPolicy('ls')).toBe('safe');
    expect(registry.getReplayPolicy('bash')).toBe('unsafe');
    expect(registry.getReplayPolicy('edit')).toBe('unsafe');
    expect(registry.getReplayPolicy('write')).toBe('unsafe');
    expect(registry.getReplayPolicy('query_metrics')).toBe('safe');
    expect(registry.getReplayPolicy('send_webhook')).toBe('unsafe');
    expect(registry.getReplayPolicy('not_registered')).toBe('unsafe');

    registry.register(makeTool('read', 'project', 'unsafe'), 'project');
    expect(registry.getReplayPolicy('read')).toBe('unsafe');
  });
});
