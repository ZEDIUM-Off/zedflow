import type { ZedflowTool } from '@zf/tools';
import {
  DirectToolExecutor,
  type ToolExecuteOptions,
  type ToolExecutor,
} from '../actors/tool-call.ts';
import type { ToolCallInput, ToolCallOutcome, ToolCallResult } from '../actors/types.ts';

export interface ScriptedToolOutcome {
  readonly ok?: boolean;
  readonly outcome?: ToolCallOutcome;
  readonly text?: string;
  readonly output?: unknown;
  readonly error?: string;
  readonly durationMs?: number;
}

export type ScriptedToolHandler = (
  input: ToolCallInput,
  options?: ToolExecuteOptions,
) => ScriptedToolOutcome | Promise<ScriptedToolOutcome>;

const resolveOk = (outcome: ScriptedToolOutcome): boolean => {
  if (outcome.ok !== undefined) {
    return outcome.ok;
  }
  if (outcome.error !== undefined) {
    return false;
  }
  return outcome.outcome === undefined || outcome.outcome === 'completed';
};

const toResult = (input: ToolCallInput, outcome: ScriptedToolOutcome): ToolCallResult => {
  const ok = resolveOk(outcome);
  const resolvedOutcome: ToolCallOutcome = outcome.outcome ?? (ok ? 'completed' : 'failed');
  return {
    toolCallId: input.toolCallId,
    name: input.name,
    ok,
    outcome: resolvedOutcome,
    text: outcome.text ?? '',
    ...(outcome.output !== undefined ? { output: outcome.output } : {}),
    ...(outcome.error !== undefined ? { error: outcome.error } : {}),
    durationMs: outcome.durationMs ?? 0,
  };
};

export class ScriptedToolExecutor implements ToolExecutor {
  readonly #handlers = new Map<string, ScriptedToolHandler>();
  readonly #calls: ToolCallInput[] = [];
  readonly #fallback: DirectToolExecutor;

  public constructor(
    handlers: Readonly<Record<string, ScriptedToolHandler>> = {},
    tools: readonly ZedflowTool[] = [],
  ) {
    this.#fallback = new DirectToolExecutor({ tools });
    for (const [name, handler] of Object.entries(handlers)) {
      this.#handlers.set(name, handler);
    }
  }

  public get calls(): readonly ToolCallInput[] {
    return [...this.#calls];
  }

  public register(name: string, handler: ScriptedToolHandler): this {
    this.#handlers.set(name, handler);
    return this;
  }

  public async execute(
    input: ToolCallInput,
    options?: ToolExecuteOptions,
  ): Promise<ToolCallResult> {
    this.#calls.push(input);
    if (input.allowlist !== undefined && !input.allowlist.includes(input.name)) {
      return toResult(input, {
        ok: false,
        error: `Tool "${input.name}" is not permitted by allowlist`,
      });
    }
    const handler = this.#handlers.get(input.name);
    if (handler === undefined) {
      return this.#fallback.execute(input, options);
    }
    try {
      const outcome = await handler(input, options);
      return toResult(input, outcome);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return toResult(input, { ok: false, error: message });
    }
  }
}
