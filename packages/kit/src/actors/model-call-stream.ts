import type { AssistantMessage, AssistantMessageEvent, CredentialBarrier } from '@zf/ai';
import type { ModelCallOptions } from './model-call.ts';
import type { ModelCallDelta } from './types.ts';

type Redactor = ReturnType<CredentialBarrier['createStreamingRedactor']>;
type Stream = AsyncIterable<AssistantMessageEvent> & {
  readonly result: () => Promise<AssistantMessage>;
};

const emitDelta = (options: ModelCallOptions | undefined, delta: ModelCallDelta): void => {
  if (!options?.signal?.aborted && delta.delta.length > 0) {
    options?.onDelta?.(delta);
  }
};

const forwardDelta = (
  event: AssistantMessageEvent,
  options: ModelCallOptions | undefined,
  redactor: Redactor | undefined,
): void => {
  if (
    event.type === 'text_delta' ||
    event.type === 'thinking_delta' ||
    event.type === 'toolcall_delta'
  ) {
    const delta = redactor ? redactor.push(event.type, event.delta) : event.delta;
    emitDelta(options, { type: event.type, delta });
  }
};

const flushDeltas = (
  message: AssistantMessage,
  options: ModelCallOptions | undefined,
  redactor: Redactor | undefined,
): void => {
  if (
    options?.signal?.aborted ||
    message.stopReason === 'error' ||
    message.stopReason === 'aborted' ||
    !redactor
  ) {
    return;
  }
  for (const type of ['text_delta', 'thinking_delta', 'toolcall_delta'] as const) {
    emitDelta(options, { type, delta: redactor.flush(type) });
  }
};

export const consumeModelStream = async (
  stream: Stream,
  options: ModelCallOptions | undefined,
  credentials: CredentialBarrier | undefined,
): Promise<AssistantMessage> => {
  const redactor = credentials?.createStreamingRedactor();
  try {
    for await (const event of stream) {
      forwardDelta(event, options, redactor);
    }
    const message = await stream.result();
    flushDeltas(message, options, redactor);
    return message;
  } finally {
    redactor?.discard();
  }
};
