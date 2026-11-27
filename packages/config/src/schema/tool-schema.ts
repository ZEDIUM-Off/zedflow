import { z } from 'zod';
import { type ConfigIssueContext, parseWithSchema } from './errors.ts';

export const toolNameSchema = z
  .string()
  .min(1)
  .regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/, 'Tool name must start with a letter and use ASCII characters');

export const toolReplayPolicySchema = z.enum(['safe', 'unsafe']);

export const toolManifestSchema = z
  .object({
    name: toolNameSchema,
    description: z.string().min(1),
    entry: z.string().min(1).optional(),
    readOnly: z.boolean().default(false),
    replay: toolReplayPolicySchema.default('unsafe'),
    tags: z.array(z.string().min(1)).default([]),
  })
  .strict();

export type ToolReplayPolicy = z.output<typeof toolReplayPolicySchema>;
export type ToolManifest = z.output<typeof toolManifestSchema>;

export const parseToolManifest = (input: unknown, context: ConfigIssueContext = {}): ToolManifest =>
  parseWithSchema(toolManifestSchema, input, context);
