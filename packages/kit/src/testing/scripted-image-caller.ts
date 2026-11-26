import type { ImageCaller, ImageCallOptions } from '../actors/image-call.ts';
import type { ImageCallInput, ImageCallResult } from '../actors/types.ts';

export type ScriptedImageResponse = Partial<ImageCallResult>;

export type ScriptedImageStep =
  | ScriptedImageResponse
  | ((
      input: ImageCallInput,
      index: number,
    ) => ScriptedImageResponse | Promise<ScriptedImageResponse>);

const formatModelRef = (ref: ImageCallInput['modelRef']): string =>
  typeof ref === 'string' ? ref : `${ref.provider}/${ref.id}`;

const normalizeImageResponse = (
  resolved: ScriptedImageResponse,
  input: ImageCallInput,
): ImageCallResult => ({
  text: resolved.text ?? '',
  images: resolved.images ?? [],
  stopReason: resolved.stopReason ?? 'stop',
  modelRef: resolved.modelRef ?? formatModelRef(input.modelRef),
  ...(resolved.usage !== undefined ? { usage: resolved.usage } : {}),
  ...(resolved.errorMessage !== undefined ? { errorMessage: resolved.errorMessage } : {}),
});

export class ScriptedImageCaller implements ImageCaller {
  readonly #steps: ScriptedImageStep[];
  readonly #calls: ImageCallInput[] = [];
  #cursor = 0;

  public constructor(steps: readonly ScriptedImageStep[] = []) {
    this.#steps = [...steps];
  }

  public get calls(): readonly ImageCallInput[] {
    return [...this.#calls];
  }

  public enqueue(...steps: readonly ScriptedImageStep[]): this {
    this.#steps.push(...steps);
    return this;
  }

  public async call(input: ImageCallInput, options?: ImageCallOptions): Promise<ImageCallResult> {
    if (options?.signal?.aborted === true) {
      throw new Error('Image call aborted');
    }
    const index = this.#cursor;
    const step = this.#steps[index];
    if (step === undefined) {
      throw new Error(`ScriptedImageCaller exhausted at call #${String(index + 1)}`);
    }
    this.#cursor += 1;
    this.#calls.push(input);
    const resolved = typeof step === 'function' ? await step(input, index) : step;
    return normalizeImageResponse(resolved, input);
  }
}
