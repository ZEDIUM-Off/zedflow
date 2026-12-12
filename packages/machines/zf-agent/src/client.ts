import { defineMachineClient } from '@zf/kit';
import { projectAgentEmission } from './client-events.ts';
import { modelReferenceKey } from '@zf/ai';
import { z } from 'zod';
import { agentModelRefSchema, thinkingLevelSchema } from './config.ts';

const context = z.object({
  lastReply: z.string(),
  turnCount: z.number().int().nonnegative(),
  model: agentModelRefSchema,
  thinking: thinkingLevelSchema,
  usage: z.object({
    inputTokens: z.number(),
    outputTokens: z.number(),
    totalTokens: z.number(),
    costUsd: z.number(),
  }),
  revision: z.string().nullable().optional(),
  lastExecution: z
    .object({
      ordinal: z.number().int().positive(),
      ok: z.boolean(),
      durationMs: z.number().nonnegative(),
    })
    .nullish(),
  queuedSteering: z.array(z.unknown()).optional(),
  lastError: z.string().nullish(),
  stopReason: z
    .enum(['max_turns', 'budget_exceeded', 'auto_stopped', 'completed', 'error', 'stopped'])
    .optional(),
});
const state: z.ZodType<string | Readonly<Record<string, unknown>>> = z.union([
  z.string(),
  z.record(z.string(), z.unknown()),
]);

/** The portable agent surface deliberately excludes messages, tools, inputs and provider thinking. */
export const agentClientDefinition = defineMachineClient({
  id: 'agent',
  version: 1,
  snapshot: z.object({
    status: z.enum(['active', 'done', 'error', 'stopped']),
    value: state,
    context,
  }),
  state: ({ value }) => value,
  status: ({ status }) => status,
  project: ({ context, status }) => ({
    lastReply: context.lastReply,
    turnCount: context.turnCount,
    model: modelReferenceKey(context.model),
    thinking: context.thinking,
    usage: context.usage,
    ...(context.lastExecution ? { lastExecution: context.lastExecution } : {}),
    ...(context.queuedSteering?.length ? { pendingCount: context.queuedSteering.length } : {}),
    ...(typeof context.lastError === 'string' ? { turnFailed: true } : {}),
    ...(status === 'done' && context.stopReason ? { stopReason: context.stopReason } : {}),
    ...(context.revision ? { revision: context.revision } : {}),
  }),
  emitted: projectAgentEmission,
  input: z.object({ prompt: z.string().optional() }).strict(),
  events: {
    PROMPT: z.object({ type: z.literal('PROMPT'), text: z.string() }).strict(),
    STEER: z.object({ type: z.literal('STEER'), text: z.string() }).strict(),
    CANCEL: z.object({ type: z.literal('CANCEL') }).strict(),
    RESET: z.object({ type: z.literal('RESET') }).strict(),
    STOP: z.object({ type: z.literal('STOP') }).strict(),
    SET_MODEL: z
      .object({ type: z.literal('SET_MODEL'), model: z.string().regex(/^[^/\s]+\/\S.*$/) })
      .strict(),
    SET_THINKING: z
      .object({ type: z.literal('SET_THINKING'), thinking: thinkingLevelSchema })
      .strict(),
  },
});

export type { ModelCatalog } from '@zf/ai';
