import {
  type AssistantMessage,
  type AssistantMessageEvent,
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

const sanitizeText = (text: string, credentials: CredentialBarrier | undefined): string => {
  if (credentials === undefined) {
    return text;
  }
  const sanitized = credentials.sanitizeForTrace(text);
  return typeof sanitized === 'string' ? sanitized : text;
};

const toDelta = (event: AssistantMessageEvent): ModelCallDelta | undefined => {
  if (
    event.type === 'text_delta' ||
    event.type === 'thinking_delta' ||
    event.type === 'toolcall_delta'
  ) {
    return { type: event.type, delta: event.delta };
  }
  return undefined;
};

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
    text: sanitizeText(rawText, credentials),
    thinking: sanitizeText(rawThinking, credentials),
    toolCalls,
    usage: toModelUsage(message.usage),
    stopReason: message.stopReason,
    modelRef,
    ...(message.responseId !== undefined ? { responseId: message.responseId } : {}),
    ...(message.errorMessage !== undefined
      ? { errorMessage: sanitizeText(message.errorMessage, credentials) }
      : {}),
  };
};

const buildAuthStreamOptions = (
  provider: string,
  signal: AbortSignal | undefined,
  credentials: CredentialBarrier | undefined,
): ModelsSimpleStreamOptions => {
  const result: ModelsSimpleStreamOptions = signal !== undefined ? { signal } : {};
  const secret = credentials?.resolve(provider);
  if (secret === undefined) {
    return result;
  }
  const apiKey = secret.apiKey ?? secret.token ?? secret.access;
  if (apiKey !== undefined) {
    result.apiKey = apiKey;
  }
  if (secret.headers !== undefined) {
    result.headers = { ...secret.headers };
  }
  return result;
};

const buildStreamOptions = (
  input: ModelCallInput,
  provider: string,
  options: ModelCallOptions | undefined,
  credentials: CredentialBarrier | undefined,
): ModelsSimpleStreamOptions => {
  const result = buildAuthStreamOptions(provider, options?.signal, credentials);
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

const consumeModelStream = async (
  stream: AsyncIterable<AssistantMessageEvent> & {
    readonly result: () => Promise<AssistantMessage>;
  },
  onDelta: ((delta: ModelCallDelta) => void) | undefined,
): Promise<AssistantMessage> => {
  for await (const event of stream) {
    const delta = toDelta(event);
    if (delta !== undefined && onDelta !== undefined) {
      onDelta(delta);
    }
  }
  return stream.result();
};

export class PiModelCaller implements ModelCaller {
  readonly #registry: ModelRegistry;
  readonly #credentials: CredentialBarrier | undefined;

  public constructor(options: PiModelCallerOptions) {
    this.#registry = options.registry;
    this.#credentials = options.credentials;
  }

  public async call(input: ModelCallInput, options?: ModelCallOptions): Promise<ModelCallResult> {
    assertJsonSerializable(input, 'modelCall.input');
    const model = this.#registry.resolve(input.modelRef);
    if (!isModelType(model, 'chat')) {
      throw new Error(`Model "${model.provider}/${model.id}" is not a chat model`);
    }
    const streamOptions = buildStreamOptions(input, model.provider, options, this.#credentials);
    const stream = this.#registry.piModels.streamSimple(
      model,
      toPiContext(input.request),
      streamOptions,
    );
    const message = await consumeModelStream(stream, options?.onDelta);
    const result = extractResult(message, `${model.provider}/${model.id}`, this.#credentials);
    assertJsonSerializable(result, 'modelCall.result');
    return result;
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
