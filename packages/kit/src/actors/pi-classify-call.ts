import {
  type ClassifierContext,
  type ClassifierQuestion,
  type ClassifierResult,
  type CredentialBarrier,
  isModelType,
  type JsonObject,
  type JsonValue,
  type ModelRegistry,
  type ModelsClassifierOptions,
} from '@zf/ai';
import {
  type ClassifyCaller,
  type ClassifyCallOptions,
  ModelClassifyCaller,
} from './classify-call.ts';
import { type ModelCaller, PiModelCaller } from './model-call.ts';
import {
  assertJsonSerializable,
  type ClassifyCallInput,
  type ClassifyCallResult,
} from './types.ts';

export interface PiClassifyCallerOptions {
  readonly registry: ModelRegistry;
  readonly credentials?: CredentialBarrier;
  readonly fallbackModelCaller?: ModelCaller;
}

const DEFAULT_CLASSIFY_INSTRUCTIONS = 'Select the best matching label for the input.';
const QUESTION_ID = 'label';

const scrub = (value: string, credentials: CredentialBarrier | undefined): string => {
  if (credentials === undefined) {
    return value;
  }
  const sanitized = credentials.sanitizeForTrace(value);
  return typeof sanitized === 'string' ? sanitized : value;
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const toJsonObject = (record: Readonly<Record<string, unknown>>): JsonObject => {
  const result: JsonObject = {};
  for (const [key, nested] of Object.entries(record)) {
    if (nested !== undefined) {
      result[key] = toJsonValue(nested);
    }
  }
  return result;
};

const toJsonValue = (value: unknown): JsonValue => {
  if (value === null || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJsonValue(item));
  }
  if (isRecord(value)) {
    return toJsonObject(value);
  }
  throw new Error(`Unsupported non-JSON value (${typeof value}) in classifier state`);
};

const buildClassifierContext = (input: ClassifyCallInput): ClassifierContext => {
  const criteria: Record<string, string> = {};
  for (const label of input.labels) {
    criteria[label] = label;
  }
  const state: JsonObject = {
    prompt: input.prompt,
    ...(input.context !== undefined ? { context: toJsonObject(input.context) } : {}),
  };
  const question: ClassifierQuestion = {
    type: 'choice',
    instructions: input.instructions ?? DEFAULT_CLASSIFY_INSTRUCTIONS,
    criteria,
  };
  return { state, questions: { [QUESTION_ID]: question } };
};

const resolveSecretAuth = (
  credentials: CredentialBarrier | undefined,
  provider: string,
): { readonly apiKey?: string; readonly headers?: Record<string, string> } => {
  const secret = credentials?.resolve(provider);
  if (secret === undefined) {
    return {};
  }
  const apiKey = secret.apiKey ?? secret.token ?? secret.access;
  return {
    ...(apiKey !== undefined ? { apiKey } : {}),
    ...(secret.headers !== undefined ? { headers: { ...secret.headers } } : {}),
  };
};

const buildClassifierOptions = (
  provider: string,
  input: ClassifyCallInput,
  options: ClassifyCallOptions | undefined,
  credentials: CredentialBarrier | undefined,
): ModelsClassifierOptions => ({
  ...resolveSecretAuth(credentials, provider),
  ...(options?.signal !== undefined ? { signal: options.signal } : {}),
  ...(input.temperature !== undefined ? { temperature: input.temperature } : {}),
});

const extractChoiceResult = (
  result: ClassifierResult,
  modelRef: string,
  credentials: CredentialBarrier | undefined,
): ClassifyCallResult => {
  if (result.stopReason !== 'stop') {
    const detail = result.errorMessage ?? `stopReason=${result.stopReason}`;
    throw new Error(
      `Classifier model "${modelRef}" failed (${result.stopReason}): ${scrub(detail, credentials)}`,
    );
  }
  const answer = result.answers[QUESTION_ID];
  if (answer === undefined || answer.type !== 'choice') {
    throw new Error(`Classifier model "${modelRef}" did not return a choice answer`);
  }
  const mapped: ClassifyCallResult = {
    label: answer.choice,
    confidence: answer.confidence,
    probabilities: { ...answer.probabilities },
    raw: scrub(JSON.stringify(result.answers), credentials),
    modelRef,
  };
  assertJsonSerializable(mapped, 'classifyCall.result');
  return mapped;
};

export class PiClassifyCaller implements ClassifyCaller {
  readonly #registry: ModelRegistry;
  readonly #credentials: CredentialBarrier | undefined;
  readonly #fallbackClassifyCaller: ModelClassifyCaller;

  public constructor(options: PiClassifyCallerOptions) {
    this.#registry = options.registry;
    this.#credentials = options.credentials;
    const fallbackModelCaller =
      options.fallbackModelCaller ??
      new PiModelCaller({
        registry: options.registry,
        ...(options.credentials !== undefined ? { credentials: options.credentials } : {}),
      });
    this.#fallbackClassifyCaller = new ModelClassifyCaller(fallbackModelCaller);
  }

  public async classify(
    input: ClassifyCallInput,
    options?: ClassifyCallOptions,
  ): Promise<ClassifyCallResult> {
    assertJsonSerializable(input, 'classifyCall.input');
    const model = this.#registry.resolve(input.modelRef);
    const modelRef = `${model.provider}/${model.id}`;
    if (isModelType(model, 'classifier')) {
      const context = buildClassifierContext(input);
      const classifyOptions = buildClassifierOptions(
        model.provider,
        input,
        options,
        this.#credentials,
      );
      const result = await this.#registry.piModels.classify(model, context, classifyOptions);
      return extractChoiceResult(result, modelRef, this.#credentials);
    }
    if (isModelType(model, 'chat')) {
      return this.#fallbackClassifyCaller.classify(input, options);
    }
    throw new Error(
      `Model "${modelRef}" does not support classification (expected classifier or chat model)`,
    );
  }
}
