import type { ClassifyCaller, ClassifyCallOptions } from '../actors/classify-call.ts';
import type { ClassifyCallInput, ClassifyCallResult } from '../actors/types.ts';

export interface ScriptedClassifyResponse {
  readonly label: string;
  readonly confidence?: number;
  readonly reasoning?: string;
  readonly raw?: string;
  readonly modelRef?: string;
}

export type ScriptedClassifyStep =
  | ScriptedClassifyResponse
  | ((
      input: ClassifyCallInput,
      index: number,
    ) => ScriptedClassifyResponse | Promise<ScriptedClassifyResponse>);

const formatModelRef = (ref: ClassifyCallInput['modelRef']): string =>
  typeof ref === 'string' ? ref : `${ref.provider}/${ref.id}`;

const normalizeClassifyResponse = (
  resolved: ScriptedClassifyResponse,
  input: ClassifyCallInput,
): ClassifyCallResult => ({
  label: resolved.label,
  ...(resolved.confidence !== undefined ? { confidence: resolved.confidence } : {}),
  ...(resolved.reasoning !== undefined ? { reasoning: resolved.reasoning } : {}),
  raw: resolved.raw ?? JSON.stringify({ label: resolved.label }),
  modelRef: resolved.modelRef ?? formatModelRef(input.modelRef),
});

export class ScriptedClassifyCaller implements ClassifyCaller {
  readonly #steps: ScriptedClassifyStep[];
  readonly #calls: ClassifyCallInput[] = [];
  #cursor = 0;

  public constructor(steps: readonly ScriptedClassifyStep[] = []) {
    this.#steps = [...steps];
  }

  public get calls(): readonly ClassifyCallInput[] {
    return [...this.#calls];
  }

  public enqueue(...steps: readonly ScriptedClassifyStep[]): this {
    this.#steps.push(...steps);
    return this;
  }

  public async classify(
    input: ClassifyCallInput,
    options?: ClassifyCallOptions,
  ): Promise<ClassifyCallResult> {
    if (options?.signal?.aborted === true) {
      throw new Error('Classify call aborted');
    }
    const index = this.#cursor;
    const step = this.#steps[index];
    if (step === undefined) {
      throw new Error(`ScriptedClassifyCaller exhausted at call #${String(index + 1)}`);
    }
    this.#cursor += 1;
    this.#calls.push(input);
    const resolved = typeof step === 'function' ? await step(input, index) : step;
    return normalizeClassifyResponse(resolved, input);
  }
}
