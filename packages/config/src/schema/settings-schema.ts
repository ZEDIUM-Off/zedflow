import { z } from 'zod';
import { type ConfigIssueContext, parseWithSchema } from './errors.ts';

export const thinkingLevelSchema = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']);

export const modelRefSchema = z
  .object({
    provider: z.string().min(1),
    id: z.string().min(1),
  })
  .strict();

export const storageSettingsSchema = z
  .object({
    mode: z.enum(['durable', 'ephemeral']).default('durable'),
    dir: z.string().min(1).optional(),
  })
  .strict();

export const settingsFileSchema = z
  .object({
    model: modelRefSchema.optional(),
    thinking: thinkingLevelSchema.optional(),
    tools: z.array(z.string().min(1)).optional(),
    storage: storageSettingsSchema.optional(),
    defaults: z.record(z.string(), z.unknown()).optional(),
    machines: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export type ThinkingLevel = z.output<typeof thinkingLevelSchema>;
export type ModelRef = z.output<typeof modelRefSchema>;
export type StorageSettings = z.output<typeof storageSettingsSchema>;
export type SettingsFile = z.output<typeof settingsFileSchema>;

export const parseSettingsFile = (input: unknown, context: ConfigIssueContext = {}): SettingsFile =>
  parseWithSchema(settingsFileSchema, input, context);
