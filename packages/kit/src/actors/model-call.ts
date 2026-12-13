import {
  type AssistantMessage,
  type CredentialBarrier,
  isModelType,
  type ModelRegistry,
  type ModelsSimpleStreamOptions,
  type TextContent,
  type ThinkingContent,
  type ToolCall,
  type Usage,
} from '@zf/ai';
import { tagActorReplayPolicy } from '@zf/config';
import { type AsyncActorLogic, createAsyncLogic } from 'xstate';
import {
  buildAuthFailureResult,
  buildAuthStreamOptions,
  type ModelCallAuthOverrides,
  type ModelCallCredentialResolver,
  type ModelCallCredentialSnapshot,
  resolveStaticCredentials,
  sanitizeModelError,
  sanitizeModelText,
} from './model-call-auth.ts';
import { consumeModelStream } from './model-call-stream.ts';
import { toPiContext } from '../request/pi-primitives.ts';
import {
  assertJsonSerializable,
  type ModelCallDelta,
  type ModelCallInput,
  type ModelCallResult,
  type ModelToolCall,
  type ModelUsage,
} from './types.ts';

export interface ModelCallOptions {
  readonly signal?: AbortSignal;
  readonly onDelta?: (delta: ModelCallDelta) => void;
}

export interface ModelCaller {
  readonly call: (input: ModelCallInput, options?: ModelCallOptions) => Promise<ModelCallResult>;
}

export interface PiModelCallerOptions {
  readonly registry: ModelRegistry;
  readonly credentials?: CredentialBarrier;
  readonly resolveCredentials?: ModelCallCredentialResolver;
}

export interface ModelCallActorOptions {
  readonly onDelta?: (delta: ModelCallDelta) => void;
}

export interface ModelCallActorEvent {
  readonly type: 'model.delta';
  readonly delta: ModelCallDelta;
}

const toModelUsage = (usage: Usage): ModelUsage => ({
  inputTokens: usage.input,
  outputTokens: usage.output,
  cacheRead: usage.cacheRead,
  cacheWrite: usage.cacheWrite,
  totalTokens: usage.totalTokens,
  costUsd: usage.cost.total,
});

const extractResult = (
  message: AssistantMessage,
  modelRef: string,
  credentials: CredentialBarrier | undefined,
): ModelCallResult => {
  const rawText = message.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('');
  const rawThinking = message.content
    .filter((block): block is ThinkingContent => block.type === 'thinking')
    .map((block) => block.thinking)
    .join('');
  const toolCalls: ModelToolCall[] = message.content
    .filter((block): block is ToolCall => block.type === 'toolCall')
    .map((block) => ({ id: block.id, name: block.name, arguments: block.arguments }));
  return {
    text: sanitizeModelText(rawText, credentials),
    thinking: sanitizeModelText(rawThinking, credentials),
    toolCalls,
    usage: toModelUsage(message.usage),
    stopReason: message.stopReason,
    modelRef,
    ...(message.responseId !== undefined ? { responseId: message.responseId } : {}),
    ...(message.errorMessage !== undefined
      ? { errorMessage: sanitizeModelText(message.errorMessage, credentials) }
      : {}),
  };
};

const buildStreamOptions = (
  input: ModelCallInput,
  options: ModelCallOptions | undefined,
  authOverrides: ModelCallAuthOverrides | undefined,
): ModelsSimpleStreamOptions => {
  const result = buildAuthStreamOptions(options?.signal, authOverrides);
  if (input.temperature !== undefined) {
    result.temperature = input.temperature;
  }
  if (input.maxTokens !== undefined) {
    result.maxTokens = input.maxTokens;
  }
  if (input.thinkingLevel !== undefined && input.thinkingLevel !== 'off') {
    result.reasoning = input.thinkingLevel;
  }
  if (input.toolChoice !== undefined) {
    result.toolChoice = input.toolChoice;
  }
  if (input.metadata !== undefined) {
    result.metadata = { ...input.metadata };
  }
  return result;
};

export class PiModelCaller implements ModelCaller {
  readonly #registry: ModelRegistry;
  readonly #credentials: CredentialBarrier | undefined;
  readonly #resolveCredentials: ModelCallCredentialResolver | undefined;

  public constructor(options: PiModelCallerOptions) {
    this.#registry = options.registry;
    this.#credentials = options.credentials;
    this.#resolveCredentials = options.resolveCredentials;
  }

  public async call(input: ModelCallInput, options?: ModelCallOptions): Promise<ModelCallResult> {
    assertJsonSerializable(input, 'modelCall.input');
    const model = this.#resolveChatModel(input.modelRef);
    const modelRef = `${model.provider}/${model.id}`;
    const snapshot = await this.#resolveSnapshot(model, options?.signal);
    const result =
      snapshot?.authError !== undefined
        ? buildAuthFailureResult(modelRef, snapshot.authError, snapshot.credentials)
        : await this.#streamResult(model, input, options, snapshot);
    assertJsonSerializable(result, 'modelCall.result');
    return result;
  }

  #resolveChatModel(
    modelRef: ModelCallInput['modelRef'],
  ): Parameters<ModelCallCredentialResolver>[0]['model'] {
    const model = this.#registry.resolve(modelRef);
    if (!isModelType(model, 'chat')) {
      throw new Error(`Model "${model.provider}/${model.id}" is not a chat model`);
    }
    return model;
  }

  async #streamResult(
    model: Parameters<ModelCallCredentialResolver>[0]['model'],
    input: ModelCallInput,
    options: ModelCallOptions | undefined,
    snapshot: ModelCallCredentialSnapshot | undefined,
  ): Promise<ModelCallResult> {
    const target = snapshot?.streamTarget ?? this.#registry.piModels;
    const stream = target.streamSimple(
      model,
      toPiContext(input.request),
      buildStreamOptions(input, options, snapshot?.authOverrides),
    );
    try {
      const message = await consumeModelStream(stream, options, snapshot?.credentials);
      return extractResult(message, `${model.provider}/${model.id}`, snapshot?.credentials);
    } catch (error) {
      throw sanitizeModelError(error, snapshot?.credentials);
    }
  }

  async #resolveSnapshot(
    model: Parameters<ModelCallCredentialResolver>[0]['model'],
    signal: AbortSignal | undefined,
  ): Promise<ModelCallCredentialSnapshot | undefined> {
    if (this.#resolveCredentials !== undefined) {
      return this.#resolveCredentials({
        model,
        ...(signal !== undefined ? { signal } : {}),
      });
    }
    return resolveStaticCredentials(this.#credentials, model.provider);
  }
}

export const createModelCallActor = (
  caller: ModelCaller,
  options: ModelCallActorOptions = {},
): AsyncActorLogic<ModelCallResult, ModelCallInput, ModelCallActorEvent> =>
  tagActorReplayPolicy(
    createAsyncLogic<ModelCallResult, ModelCallInput, ModelCallActorEvent>({
      id: 'modelCall',
      run: async ({ input, signal }, enq) => {
        assertJsonSerializable(input, 'modelCall.input');
        const result = await caller.call(input, {
          signal,
          onDelta: (delta) => {
            enq.emit({ type: 'model.delta', delta });
            options.onDelta?.(delta);
          },
        });
        assertJsonSerializable(result, 'modelCall.result');
        return result;
      },
    }),
    'safe',
  );
