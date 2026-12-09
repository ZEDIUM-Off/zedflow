import type { ModelCaller, ModelCallOptions } from '../actors/model-call.ts';
import type {
  ModelCallDelta,
  ModelCallInput,
  ModelCallResult,
  ModelUsage,
} from '../actors/types.ts';

export interface ScriptedModelResponse extends Partial<ModelCallResult> {
  readonly deltas?: readonly ModelCallDelta[];
}

export type ScriptedModelStep =
  | ScriptedModelResponse
  | ((
      input: ModelCallInput,
      index: number,
    ) => ScriptedModelResponse | Promise<ScriptedModelResponse>);

const DEFAULT_USAGE: ModelUsage = {
  inputTokens: 10,
  outputTokens: 5,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 15,
  costUsd: 0,
};

const formatModelRef = (ref: ModelCallInput['modelRef']): string =>
  typeof ref === 'string' ? ref : `${ref.provider}/${ref.id}`;

const optionalMeta = (step: ScriptedModelResponse): Partial<ModelCallResult> => ({
  ...(step.responseId !== undefined ? { responseId: step.responseId } : {}),
  ...(step.errorMessage !== undefined ? { errorMessage: step.errorMessage } : {}),
});

const normalizeResponse = (step: ScriptedModelResponse, input: ModelCallInput): ModelCallResult => {
  const toolCalls = step.toolCalls ?? [];
  return {
    text: step.text ?? '',
    thinking: step.thinking ?? '',
    toolCalls,
    usage: step.usage ?? DEFAULT_USAGE,
    stopReason: step.stopReason ?? (toolCalls.length > 0 ? 'toolUse' : 'stop'),
    modelRef: step.modelRef ?? formatModelRef(input.modelRef),
    ...optionalMeta(step),
  };
};

const emitDeltas = (
  resolved: ScriptedModelResponse,
  onDelta: ((delta: ModelCallDelta) => void) | undefined,
): void => {
  if (onDelta === undefined) {
    return;
  }
  const deltas: readonly ModelCallDelta[] =
    resolved.deltas ??
    (resolved.text !== undefined && resolved.text.length > 0
      ? [{ type: 'text_delta', delta: resolved.text }]
      : []);
  for (const delta of deltas) {
    onDelta(delta);
  }
};

export class ScriptedModelCaller implements ModelCaller {
  readonly #steps: ScriptedModelStep[];
  readonly #calls: ModelCallInput[] = [];
  #cursor = 0;

  public constructor(steps: readonly ScriptedModelStep[] = []) {
    this.#steps = [...steps];
  }

  public get calls(): readonly ModelCallInput[] {
    return [...this.#calls];
  }

  public enqueue(...steps: readonly ScriptedModelStep[]): this {
    this.#steps.push(...steps);
    return this;
  }

  public async call(input: ModelCallInput, options?: ModelCallOptions): Promise<ModelCallResult> {
    if (options?.signal?.aborted === true) {
      throw new Error('Model call aborted');
    }
    const index = this.#cursor;
    const step = this.#steps[index];
    if (step === undefined) {
      throw new Error(`ScriptedModelCaller exhausted at call #${String(index + 1)}`);
    }
    this.#cursor += 1;
    this.#calls.push(input);
    const resolved = typeof step === 'function' ? await step(input, index) : step;
    emitDeltas(resolved, options?.onDelta);
    return normalizeResponse(resolved, input);
  }
}
