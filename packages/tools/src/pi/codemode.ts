import {
  type CodemodeExecuteOptions,
  type CodemodeResult,
  type CodemodeTool,
  type CodemodeToolContext,
  type CodemodeWasmModule,
  InlineCodemodeSandbox,
  type InlineCodemodeSandboxOptions,
  loadQuickJSWasm,
} from '@earendil-works/pi-codemode';
import { createToolRunContext } from '../custom/run-context.ts';
import type { ZedflowTool } from '../custom/define-tool.ts';

export interface CodeModeHostOptions {
  readonly tools?: readonly ZedflowTool[];
  readonly globals?: readonly ZedflowTool[];
  readonly timeoutMs?: number;
  readonly memoryLimitBytes?: number;
  readonly interruptBudget?: number;
  readonly wasm?: CodemodeWasmModule | Promise<CodemodeWasmModule>;
}

const buildSandboxOptions = (options: CodeModeHostOptions): InlineCodemodeSandboxOptions => ({
  wasm: options.wasm ?? loadQuickJSWasm(),
  ...(options.tools !== undefined ? { tools: options.tools.map(toCodemodeTool) } : {}),
  ...(options.globals !== undefined ? { globals: options.globals.map(toCodemodeTool) } : {}),
  ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  ...(options.memoryLimitBytes !== undefined ? { memoryLimitBytes: options.memoryLimitBytes } : {}),
  ...(options.interruptBudget !== undefined ? { interruptBudget: options.interruptBudget } : {}),
});

export const toCodemodeTool = (tool: ZedflowTool): CodemodeTool => ({
  name: tool.name,
  description: tool.description,
  inputSchema: { ...tool.inputSchema },
  outputSchema: { ...tool.outputSchema },
  execute: async (args: unknown, context: CodemodeToolContext): Promise<unknown> => {
    const toolCallId = `codemode-${tool.name}-${Date.now()}`;
    const result = await tool.execute(args, createToolRunContext(toolCallId, context.signal));
    return result.output;
  },
});

export class CodeModeHost {
  readonly #sandbox: InlineCodemodeSandbox;
  #disposed = false;

  public constructor(options: CodeModeHostOptions = {}) {
    this.#sandbox = new InlineCodemodeSandbox(buildSandboxOptions(options));
  }

  public isDisposed(): boolean {
    return this.#disposed;
  }

  public registerTool(tool: ZedflowTool): void {
    this.#assertActive();
    this.#sandbox.registerTool(toCodemodeTool(tool));
  }

  public unregisterTool(name: string): boolean {
    this.#assertActive();
    return this.#sandbox.unregisterTool(name);
  }

  public listTools(): readonly CodemodeTool[] {
    return this.#sandbox.tools;
  }

  public async execute(code: string, options?: CodemodeExecuteOptions): Promise<CodemodeResult> {
    this.#assertActive();
    return this.#sandbox.execute(code, options);
  }

  public async dispose(): Promise<void> {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    await this.#sandbox.close();
  }

  #assertActive(): void {
    if (this.#disposed) {
      throw new Error('CodeModeHost has been disposed');
    }
  }
}
