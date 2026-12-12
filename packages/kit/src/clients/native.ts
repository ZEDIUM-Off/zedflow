import { z } from 'zod';
import { defineActorClient } from './define.ts';

const status = z.enum(['active', 'done', 'error', 'stopped']);
const usage = z.object({
  inputTokens: z.number(),
  outputTokens: z.number(),
  totalTokens: z.number(),
  costUsd: z.number(),
});
const snapshot = <Output extends z.ZodType>(
  output: Output,
): z.ZodObject<{ status: typeof status; output: z.ZodOptional<Output> }> =>
  z.object({
    status,
    output: output.optional(),
  });
const modelResult = z.object({
  modelRef: z.string(),
  stopReason: z.string(),
  usage,
});
const toolResult = z.object({
  ok: z.boolean(),
  outcome: z.enum(['completed', 'failed', 'interrupted', 'restart_limit']),
  durationMs: z.number(),
});

/** Metadata only. Text, thinking, requests and tool calls require an author's explicit projection. */
export const modelCallClient = defineActorClient({
  id: 'modelCall',
  version: 1,
  snapshot: snapshot(modelResult),
  state: ({ status }) => status,
  status: ({ status }) => status,
  project: ({ output }) => ({ ...output }),
  events: {},
});

/** Raw tool output, arguments and errors are never copied into this default profile. */
export const toolCallClient = defineActorClient({
  id: 'toolCall',
  version: 1,
  snapshot: snapshot(toolResult),
  state: ({ status }) => status,
  status: ({ status }) => status,
  project: ({ output }) => ({ ...output }),
  events: {},
});

export const codeCallClient = defineActorClient({
  id: 'codeCall',
  version: 1,
  snapshot: snapshot(toolResult.extend({ revision: z.string().nullable().optional() })),
  state: ({ status }) => status,
  status: ({ status }) => status,
  project: ({ output }) => ({ ...output }),
  events: {},
});

export const classifyCallClient = defineActorClient({
  id: 'classifyCall',
  version: 1,
  snapshot: snapshot(z.object({ modelRef: z.string(), usage: usage.optional() })),
  state: ({ status }) => status,
  status: ({ status }) => status,
  project: ({ output }) => ({ ...output }),
  events: {},
});

export const imageCallClient = defineActorClient({
  id: 'imageCall',
  version: 1,
  snapshot: snapshot(modelResult.extend({ usage: usage.optional() })),
  state: ({ status }) => status,
  status: ({ status }) => status,
  project: ({ output }) => ({ ...output }),
  events: {},
});

export const createModelCallClient = modelCallClient.connect;
export const createToolCallClient = toolCallClient.connect;
export const createCodeCallClient = codeCallClient.connect;
export const createClassifyCallClient = classifyCallClient.connect;
export const createImageCallClient = imageCallClient.connect;
