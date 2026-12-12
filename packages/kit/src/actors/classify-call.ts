import { tagActorReplayPolicy } from '@zf/config';
import { type AsyncActorLogic, createAsyncLogic } from 'xstate';
import { z, type ZodType } from 'zod';
import { RequestAssembler } from '../request/assemble.ts';
import { HistoryElement } from '../request/history-element.ts';
import { SystemPromptElement } from '../request/system-prompt-element.ts';
import type { ModelCaller } from './model-call.ts';
import {
  assertJsonSerializable,
  type ClassifyCallInput,
  type ClassifyCallResult,
} from './types.ts';

export interface ClassifyCallOptions {
  readonly signal?: AbortSignal;
}

export interface ClassifyCaller {
  readonly classify: (
    input: ClassifyCallInput,
    options?: ClassifyCallOptions,
  ) => Promise<ClassifyCallResult>;
}

export interface ClassifyActorOptions<TLabel extends string = string> {
  readonly schema?: ZodType<ClassifyCallResult<TLabel>>;
  readonly allowedLabels?: readonly TLabel[];
}

const parsedPayloadSchema = z.object({
  label: z.string().min(1),
  confidence: z.number().min(0).max(1).optional(),
  reasoning: z.string().optional(),
});

const buildClassifierSystemPrompt = (input: ClassifyCallInput): string => {
  const allowed = input.labels.join(', ');
  const base = `Classify the user input into exactly one of these labels: ${allowed}. Respond with strict JSON: {"label":"<one label>","confidence":0..1,"reasoning":"<brief>"}.`;
  return input.instructions !== undefined ? `${base}\n${input.instructions}` : base;
};

const buildClassifierUserPrompt = (input: ClassifyCallInput): string => {
  if (input.context === undefined) {
    return input.prompt;
  }
  return `${input.prompt}\n\nContext:\n${JSON.stringify(input.context)}`;
};

const parseClassificationJson = (
  raw: string,
  labels: readonly string[],
  modelRef: string,
): ClassifyCallResult => {
  const trimmed = raw.trim();
  const match = trimmed.match(/\{[\s\S]*\}/);
  if (match !== null) {
    const parsed = parsedPayloadSchema.safeParse(JSON.parse(match[0]));
    if (parsed.success) {
      return {
        label: parsed.data.label,
        ...(parsed.data.confidence !== undefined ? { confidence: parsed.data.confidence } : {}),
        ...(parsed.data.reasoning !== undefined ? { reasoning: parsed.data.reasoning } : {}),
        raw,
        modelRef,
      };
    }
  }
  const direct = labels.find((label) => trimmed.toLowerCase() === label.toLowerCase());
  if (direct !== undefined) {
    return { label: direct, raw, modelRef };
  }
  throw new Error(`Unable to parse classification label from response: "${trimmed}"`);
};

const defaultResultSchema = z.object({
  label: z.string().min(1),
  confidence: z.number().min(0).max(1).optional(),
  probabilities: z.record(z.string(), z.number()).optional(),
  reasoning: z.string().optional(),
  raw: z.string(),
  modelRef: z.string().min(1),
});

const validateClassificationResult = <TLabel extends string>(
  result: ClassifyCallResult,
  input: ClassifyCallInput,
  options: ClassifyActorOptions<TLabel>,
): ClassifyCallResult<TLabel> => {
  if (options.schema !== undefined) {
    const parsed = options.schema.parse(result);
    assertJsonSerializable(parsed, 'classifyCall.result');
    return parsed;
  }
  return checkLabel<TLabel>(result, options.allowedLabels ?? input.labels);
};
const checkLabel = <TLabel extends string>(
  result: ClassifyCallResult,
  allowed: readonly string[],
): ClassifyCallResult<TLabel> => {
  if (allowed.length > 0 && !allowed.includes(result.label)) {
    throw new Error(
      `Classification label "${result.label}" is not in allowed labels [${allowed.join(', ')}]`,
    );
  }
  const checked = defaultResultSchema.parse(result);
  assertJsonSerializable(result, 'classifyCall.result');
  return {
    label: checked.label as TLabel,
    ...(result.usage ? { usage: result.usage } : {}),
    ...(checked.confidence !== undefined ? { confidence: checked.confidence } : {}),
    ...(checked.probabilities !== undefined ? { probabilities: checked.probabilities } : {}),
    ...(checked.reasoning !== undefined ? { reasoning: checked.reasoning } : {}),
    raw: checked.raw,
    modelRef: checked.modelRef,
  };
};

export class ModelClassifyCaller implements ClassifyCaller {
  readonly #modelCaller: ModelCaller;

  public constructor(modelCaller: ModelCaller) {
    this.#modelCaller = modelCaller;
  }

  public async classify(
    input: ClassifyCallInput,
    options?: ClassifyCallOptions,
  ): Promise<ClassifyCallResult> {
    assertJsonSerializable(input, 'classifyCall.input');
    const assembler = new RequestAssembler([
      new SystemPromptElement(buildClassifierSystemPrompt(input), 'classify-system'),
      new HistoryElement(
        [{ role: 'user', content: buildClassifierUserPrompt(input), timestamp: Date.now() }],
        'classify-input',
      ),
    ]);
    const callOptions = options?.signal !== undefined ? { signal: options.signal } : undefined;
    const response = await this.#modelCaller.call(
      {
        modelRef: input.modelRef,
        request: assembler.assemble(),
        ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
      },
      callOptions,
    );
    return {
      ...parseClassificationJson(response.text, input.labels, response.modelRef),
      usage: response.usage,
    };
  }
}

export const createClassifyCallActor = <TLabel extends string = string>(
  caller: ClassifyCaller,
  options: ClassifyActorOptions<TLabel> = {},
): AsyncActorLogic<ClassifyCallResult<TLabel>, ClassifyCallInput> =>
  tagActorReplayPolicy(
    createAsyncLogic<ClassifyCallResult<TLabel>, ClassifyCallInput>({
      id: 'classifyCall',
      run: async ({ input, signal }) => {
        assertJsonSerializable(input, 'classifyCall.input');
        const rawResult = await caller.classify(input, { signal });
        return validateClassificationResult(rawResult, input, options);
      },
    }),
    'safe',
  );
