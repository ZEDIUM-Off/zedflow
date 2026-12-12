import type { AnyStateMachine } from 'xstate';
import type { ModelCatalogConfig } from '@zf/config';
import type { CodemodeCall, ToolMemoFn, ZedflowTool } from '@zf/tools';
import type { RequestToolSpec } from '../request/pi-primitives.ts';
import type { Skill } from '../skills/index.ts';
import type { ToolCallInput, ToolCallResult, ModelUsage, ModelCallInput } from '../actors/types.ts';
import type { ToolExecutor } from '../actors/tool-call.ts';
import type { KitActors } from '../paradigm/kit-services.ts';
import type { Action } from './command.ts';
import type { CodeArchive } from './archive.ts';

export interface CodeCallInput extends ToolCallInput {
  readonly modelCatalog?: ModelCatalogConfig;
  readonly revision?: string;
  readonly specs?: readonly RequestToolSpec[];
  readonly budget?: {
    readonly tokens: number | null;
    readonly cost: number | null;
    readonly calls: number;
  };
}
export interface CodeCallResult extends ToolCallResult {
  /** Null discards an unreadable cursor; absent retains the last valid workspace. */
  readonly revision?: string | null;
  readonly usage?: readonly ModelUsage[];
}
export interface CodeCallOptions {
  /** Host policy runs before every nested model, classification, or image actor is started. */
  readonly validateModel?: (ref: ModelCallInput['modelRef']) => void;
  readonly archive?: CodeArchive;
  readonly tools?: readonly ZedflowTool[];
  readonly modules?: Readonly<Record<string, object>>;
  readonly skills?: readonly Skill[];
  readonly machines?: Readonly<Record<string, AnyStateMachine>>;
  readonly actors?: Partial<Pick<KitActors, 'modelCall' | 'classifyCall' | 'imageCall'>>;
  readonly toolExecutor?: ToolExecutor;
  readonly timeoutMs?: number;
  readonly memoryLimitBytes?: number;
  readonly maxCalls?: number;
}
export interface CodeProgress {
  readonly type: 'code.progress';
  readonly toolCallId: string;
  readonly phase: 'checking' | 'running';
  readonly entry: string;
}
export interface CodeContext {
  readonly progress: (phase: CodeProgress['phase'], entry: string) => void;
  readonly action: Action;
  readonly archive: CodeArchive;
  readonly input: CodeCallInput;
  readonly attempt: string;
  readonly options: CodeCallOptions;
  readonly memo: ToolMemoFn;
  readonly signal: AbortSignal;
  readonly output: (chunk: string) => void;
  readonly usage: Map<number, ModelUsage>;
  readonly calls: CodemodeCall[];
}
