import {
  type AssistantImages,
  type AssistantMessage,
  type Context,
  type CredentialBarrier,
  type ImageContent,
  isModelType,
  type ModelRegistry,
  supportsCapability,
  supportsImageInput,
  type TextContent,
  type Usage,
} from '@zf/ai';
import { tagActorReplayPolicy } from '@zf/config';
import { type AsyncActorLogic, createAsyncLogic } from 'xstate';
import {
  assertJsonSerializable,
  type ImageAttachment,
  type ImageCallInput,
  type ImageCallResult,
  type ModelUsage,
} from './types.ts';

export interface ImageCallOptions {
  readonly signal?: AbortSignal;
}

export interface ImageCaller {
  readonly call: (input: ImageCallInput, options?: ImageCallOptions) => Promise<ImageCallResult>;
}

export interface PiImageCallerOptions {
  readonly registry: ModelRegistry;
  readonly credentials?: CredentialBarrier;
}

const toUsage = (usage: Usage | undefined): ModelUsage | undefined => {
  if (usage === undefined) {
    return undefined;
  }
  return {
    inputTokens: usage.input,
    outputTokens: usage.output,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    totalTokens: usage.totalTokens,
    costUsd: usage.cost.total,
  };
};

const scrub = (value: string, credentials: CredentialBarrier | undefined): string => {
  if (credentials === undefined) {
    return value;
  }
  const sanitized = credentials.sanitizeForTrace(value);
  return typeof sanitized === 'string' ? sanitized : value;
};

const toMultimodalBlocks = (input: ImageCallInput): (TextContent | ImageContent)[] => [
  { type: 'text', text: input.prompt },
  ...(input.images ?? []).map((img): ImageContent => ({
    type: 'image',
    data: img.data,
    mimeType: img.mimeType,
  })),
];

const fromGeneratedImages = (
  result: AssistantImages,
  modelRef: string,
  credentials: CredentialBarrier | undefined,
): ImageCallResult => {
  const text = result.output
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
  const images: ImageAttachment[] = result.output
    .filter((block): block is ImageContent => block.type === 'image')
    .map((block) => ({ mimeType: block.mimeType, data: block.data }));
  const usage = toUsage(result.usage);
  return {
    text: scrub(text, credentials),
    images,
    stopReason: result.stopReason,
    modelRef,
    ...(usage !== undefined ? { usage } : {}),
    ...(result.errorMessage !== undefined
      ? { errorMessage: scrub(result.errorMessage, credentials) }
      : {}),
  };
};

const fromChatVisionMessage = (
  message: AssistantMessage,
  modelRef: string,
  credentials: CredentialBarrier | undefined,
): ImageCallResult => {
  const text = message.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('');
  const usage = toUsage(message.usage);
  return {
    text: scrub(text, credentials),
    images: [],
    stopReason: message.stopReason,
    modelRef,
    ...(usage !== undefined ? { usage } : {}),
    ...(message.errorMessage !== undefined
      ? { errorMessage: scrub(message.errorMessage, credentials) }
      : {}),
  };
};

const resolveSecretKey = (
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

const resolveAuthOptions = (
  provider: string,
  options: ImageCallOptions | undefined,
  credentials: CredentialBarrier | undefined,
): {
  readonly signal?: AbortSignal;
  readonly apiKey?: string;
  readonly headers?: Record<string, string>;
} => ({
  ...resolveSecretKey(credentials, provider),
  ...(options?.signal !== undefined ? { signal: options.signal } : {}),
});

export class PiImageCaller implements ImageCaller {
  readonly #registry: ModelRegistry;
  readonly #credentials: CredentialBarrier | undefined;

  public constructor(options: PiImageCallerOptions) {
    this.#registry = options.registry;
    this.#credentials = options.credentials;
  }

  public async call(input: ImageCallInput, options?: ImageCallOptions): Promise<ImageCallResult> {
    assertJsonSerializable(input, 'imageCall.input');
    const model = this.#registry.resolve(input.modelRef);
    const modelRef = `${model.provider}/${model.id}`;
    const auth = resolveAuthOptions(model.provider, options, this.#credentials);
    if (isModelType(model, 'image') && supportsCapability(model, 'image')) {
      const generated = await this.#registry.piModels.generateImages(
        model,
        { input: toMultimodalBlocks(input) },
        { ...auth, ...(input.metadata !== undefined ? { metadata: { ...input.metadata } } : {}) },
      );
      return fromGeneratedImages(generated, modelRef, this.#credentials);
    }
    if (isModelType(model, 'chat') && supportsImageInput(model)) {
      const context: Context = {
        ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
        messages: [{ role: 'user', content: toMultimodalBlocks(input), timestamp: Date.now() }],
      };
      const message = await this.#registry.piModels.completeSimple(model, context, {
        ...auth,
        ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
      });
      return fromChatVisionMessage(message, modelRef, this.#credentials);
    }
    throw new Error(`Model "${modelRef}" does not support image input or image generation`);
  }
}

export const createImageCallActor = (
  caller: ImageCaller,
): AsyncActorLogic<ImageCallResult, ImageCallInput> =>
  tagActorReplayPolicy(
    createAsyncLogic<ImageCallResult, ImageCallInput>({
      id: 'imageCall',
      run: async ({ input, signal }) => {
        assertJsonSerializable(input, 'imageCall.input');
        const result = await caller.call(input, { signal });
        assertJsonSerializable(result, 'imageCall.result');
        return result;
      },
    }),
    'safe',
  );
