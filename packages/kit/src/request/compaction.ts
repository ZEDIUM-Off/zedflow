import type { RequestMessage } from './pi-primitives.ts';

export interface CompactionOptions {
  readonly maxTokens?: number;
  readonly maxChars?: number;
  readonly charsPerToken?: number;
  readonly preserveRecent?: number;
}

export interface CompactionResult {
  readonly messages: readonly RequestMessage[];
  readonly droppedCount: number;
  readonly estimatedChars: number;
  readonly estimatedTokens: number;
  readonly truncated: boolean;
}

interface MessageGroup {
  readonly messages: readonly RequestMessage[];
  readonly chars: number;
  readonly pinned: boolean;
}

export const estimateMessageChars = (message: RequestMessage): number => {
  if (message.role === 'user') {
    const imagesChars = (message.images?.length ?? 0) * 256;
    return message.content.length + imagesChars;
  }
  if (message.role === 'toolResult') {
    return message.toolName.length + message.content.length;
  }
  const thinkingChars = message.thinking?.length ?? 0;
  const toolChars = (message.toolCalls ?? []).reduce(
    (sum, call) => sum + call.name.length + JSON.stringify(call.arguments).length,
    0,
  );
  return message.content.length + thinkingChars + toolChars;
};

const collectToolGroup = (
  messages: readonly RequestMessage[],
  startIndex: number,
  callIds: ReadonlySet<string>,
): { readonly group: MessageGroup; readonly nextIndex: number } => {
  const first = messages[startIndex];
  const collected: RequestMessage[] = first !== undefined ? [first] : [];
  let cursor = startIndex + 1;
  while (cursor < messages.length) {
    const candidate = messages[cursor];
    if (candidate?.role !== 'toolResult' || !callIds.has(candidate.toolCallId)) {
      break;
    }
    collected.push(candidate);
    cursor += 1;
  }
  const chars = collected.reduce((sum, item) => sum + estimateMessageChars(item), 0);
  const pinned = collected.some((item) => item.pinned === true);
  return { group: { messages: collected, chars, pinned }, nextIndex: cursor };
};

const nextMessageGroup = (
  messages: readonly RequestMessage[],
  index: number,
  current: RequestMessage,
): { readonly group: MessageGroup; readonly nextIndex: number } => {
  if (current.role === 'assistant' && (current.toolCalls?.length ?? 0) > 0) {
    const callIds = new Set((current.toolCalls ?? []).map((call) => call.id));
    return collectToolGroup(messages, index, callIds);
  }
  return {
    group: {
      messages: [current],
      chars: estimateMessageChars(current),
      pinned: current.pinned === true,
    },
    nextIndex: index + 1,
  };
};

const groupMessages = (messages: readonly RequestMessage[]): readonly MessageGroup[] => {
  const groups: MessageGroup[] = [];
  let index = 0;
  while (index < messages.length) {
    const current = messages[index];
    if (current === undefined) {
      break;
    }
    const { group, nextIndex } = nextMessageGroup(messages, index, current);
    groups.push(group);
    index = nextIndex;
  }
  return groups;
};

const resolveCharBudget = (options: CompactionOptions, charsPerToken: number): number => {
  if (options.maxChars !== undefined) {
    return Math.max(0, options.maxChars);
  }
  if (options.maxTokens !== undefined) {
    return Math.max(0, options.maxTokens * charsPerToken);
  }
  return Number.POSITIVE_INFINITY;
};

const dropOrphanLeadingToolResults = (
  messages: readonly RequestMessage[],
): readonly RequestMessage[] => {
  let start = 0;
  while (start < messages.length && messages[start]?.role === 'toolResult') {
    start += 1;
  }
  return messages.slice(start);
};

const selectKeptMessages = (
  groups: readonly MessageGroup[],
  budget: number,
  preserveRecent: number,
): readonly RequestMessage[] => {
  const protectedFrom = Math.max(0, groups.length - preserveRecent);
  let totalChars = groups.reduce((sum, group) => sum + group.chars, 0);
  const kept: RequestMessage[] = [];
  for (let index = 0; index < groups.length; index += 1) {
    const group = groups[index];
    if (group === undefined) {
      continue;
    }
    if (!group.pinned && index < protectedFrom && totalChars > budget) {
      totalChars -= group.chars;
    } else {
      kept.push(...group.messages);
    }
  }
  return kept;
};

export const compactMessages = (
  messages: readonly RequestMessage[],
  options: CompactionOptions = {},
): CompactionResult => {
  const charsPerToken = Math.max(1, options.charsPerToken ?? 4);
  const budget = resolveCharBudget(options, charsPerToken);
  const preserveRecent = Math.max(0, options.preserveRecent ?? 0);
  const kept = selectKeptMessages(groupMessages(messages), budget, preserveRecent);
  const normalized = dropOrphanLeadingToolResults(kept);
  const estimatedChars = normalized.reduce((sum, item) => sum + estimateMessageChars(item), 0);
  const droppedCount = messages.length - normalized.length;
  return {
    messages: normalized,
    droppedCount,
    estimatedChars,
    estimatedTokens: Math.ceil(estimatedChars / charsPerToken),
    truncated: droppedCount > 0,
  };
};
