import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type {
  AssistantMessage,
  Context,
  ImageContent,
  JsonObject,
  Message,
  TextContent,
  ThinkingContent,
  Tool,
  ToolCall,
  Usage,
  UserMessage,
} from '@zf/ai';

export interface ImageAttachment {
  readonly mimeType: string;
  readonly data: string;
}

export interface ModelToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: JsonObject;
}

export interface RequestToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface UserRequestMessage {
  readonly role: 'user';
  readonly content: string;
  readonly images?: readonly ImageAttachment[];
  readonly timestamp: number;
  readonly pinned?: boolean;
}

export interface AssistantRequestMessage {
  readonly role: 'assistant';
  readonly content: string;
  readonly thinking?: string;
  readonly toolCalls?: readonly ModelToolCall[];
  readonly timestamp: number;
  readonly pinned?: boolean;
}

export interface ToolResultRequestMessage {
  readonly role: 'toolResult';
  readonly toolCallId: string;
  readonly toolName: string;
  readonly content: string;
  readonly isError: boolean;
  readonly timestamp: number;
  readonly pinned?: boolean;
}

export type RequestMessage =
  | UserRequestMessage
  | AssistantRequestMessage
  | ToolResultRequestMessage;

export type RequestSection = 'system' | 'messages' | 'tools' | 'custom';

export interface RequestProvenance {
  readonly elementId: string;
  readonly section: RequestSection;
  readonly chars: number;
  readonly itemCount: number;
}

export interface AssembledRequest {
  readonly systemPrompt: string;
  readonly messages: readonly RequestMessage[];
  readonly tools: readonly RequestToolSpec[];
  readonly provenance: readonly RequestProvenance[];
}

const ZERO_USAGE: Usage = {
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 0,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

const toUserPiMessage = (message: UserRequestMessage): UserMessage => {
  if (message.images === undefined || message.images.length === 0) {
    return { role: 'user', content: message.content, timestamp: message.timestamp };
  }
  const blocks: (TextContent | ImageContent)[] = [
    { type: 'text', text: message.content },
    ...message.images.map((img): ImageContent => ({
      type: 'image',
      data: img.data,
      mimeType: img.mimeType,
    })),
  ];
  return { role: 'user', content: blocks, timestamp: message.timestamp };
};

const buildAssistantBlocks = (
  message: AssistantRequestMessage,
): (TextContent | ThinkingContent | ToolCall)[] => {
  const blocks: (TextContent | ThinkingContent | ToolCall)[] = [];
  if (message.thinking !== undefined && message.thinking.length > 0) {
    blocks.push({ type: 'thinking', thinking: message.thinking });
  }
  if (message.content.length > 0) {
    blocks.push({ type: 'text', text: message.content });
  }
  for (const call of message.toolCalls ?? []) {
    blocks.push({ type: 'toolCall', id: call.id, name: call.name, arguments: call.arguments });
  }
  return blocks;
};

const toAssistantPiMessage = (message: AssistantRequestMessage): AssistantMessage => ({
  role: 'assistant',
  content: buildAssistantBlocks(message),
  api: 'openai-completions',
  provider: 'zedflow',
  model: 'history',
  usage: ZERO_USAGE,
  stopReason: (message.toolCalls?.length ?? 0) > 0 ? 'toolUse' : 'stop',
  timestamp: message.timestamp,
});

export const toPiMessage = (message: RequestMessage): Message => {
  if (message.role === 'user') {
    return toUserPiMessage(message);
  }
  if (message.role === 'assistant') {
    return toAssistantPiMessage(message);
  }
  return {
    role: 'toolResult',
    toolCallId: message.toolCallId,
    toolName: message.toolName,
    content: [{ type: 'text', text: message.content }],
    isError: message.isError,
    timestamp: message.timestamp,
  };
};

export const toPiContext = (request: AssembledRequest): Context => {
  const tools: Tool[] = request.tools.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parameters: { ...spec.parameters },
  }));
  return {
    ...(request.systemPrompt.length > 0 ? { systemPrompt: request.systemPrompt } : {}),
    messages: request.messages.map((message) => toPiMessage(message)),
    ...(tools.length > 0 ? { tools } : {}),
  };
};

const extractText = (content: string | readonly (TextContent | ImageContent)[]): string => {
  if (typeof content === 'string') {
    return content;
  }
  return content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('\n');
};

const fromAssistantAgentMessage = (message: AssistantMessage): AssistantRequestMessage => {
  const text = message.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join('');
  const thinking = message.content
    .filter((block): block is ThinkingContent => block.type === 'thinking')
    .map((block) => block.thinking)
    .join('');
  const toolCalls: ModelToolCall[] = message.content
    .filter((block): block is ToolCall => block.type === 'toolCall')
    .map((block) => ({ id: block.id, name: block.name, arguments: block.arguments }));
  return {
    role: 'assistant',
    content: text,
    ...(thinking.length > 0 ? { thinking } : {}),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    timestamp: message.timestamp,
  };
};

export const fromPiAgentMessages = (messages: readonly AgentMessage[]): RequestMessage[] => {
  const output: RequestMessage[] = [];
  for (const message of messages) {
    if (message.role === 'user') {
      output.push({
        role: 'user',
        content: extractText(message.content),
        timestamp: message.timestamp,
      });
    } else if (message.role === 'assistant') {
      output.push(fromAssistantAgentMessage(message));
    } else if (message.role === 'toolResult') {
      output.push({
        role: 'toolResult',
        toolCallId: message.toolCallId,
        toolName: message.toolName,
        content: extractText(message.content),
        isError: message.isError,
        timestamp: message.timestamp,
      });
    }
  }
  return output;
};
