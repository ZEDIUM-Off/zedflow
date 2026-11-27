import type { ParsedCliArgs } from '../args/parser.ts';
import { type DiscoveredTool, ToolScanner } from '../discovery/tools-scan.ts';
import type { CliContext } from './context.ts';

const formatToolsList = (tools: readonly DiscoveredTool[]): string => {
  if (tools.length === 0) {
    return 'No tools discovered.';
  }
  return tools
    .map((tool) => {
      const mode = tool.readOnly ? 'readonly' : 'readwrite';
      return `${tool.name}  [${tool.scope}, ${mode}, replay:${tool.replay}]  ${tool.description}`;
    })
    .join('\n');
};

export class ToolsCommand {
  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const action = parsed.subargs[0];
    if (action !== 'list') {
      ctx.presenter.error('Usage: zf tools list');
      return 1;
    }
    const scanner = new ToolScanner(ctx.paths);
    const tools = await scanner.list();
    ctx.presenter.data({ tools }, formatToolsList(tools));
    return 0;
  }
}
