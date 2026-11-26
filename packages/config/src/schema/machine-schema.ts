import { z } from 'zod';
import { type ConfigIssueContext, parseWithSchema } from './errors.ts';

export const machineIdSchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'Machine id must use lowercase ASCII letters, digits, or hyphens');

export const machineManifestSchema = z
  .object({
    id: machineIdSchema,
    version: z.string().min(1).default('0.0.0'),
    entry: z.string().min(1),
    description: z.string().optional(),
    configEntry: z.string().min(1).optional(),
    toolsDir: z.string().min(1).optional(),
    defaults: z.record(z.string(), z.unknown()).optional(),
    tags: z.array(z.string().min(1)).optional(),
  })
  .strict();

export type MachineManifest = z.output<typeof machineManifestSchema>;

export const parseMachineManifest = (
  input: unknown,
  context: ConfigIssueContext = {},
): MachineManifest => parseWithSchema(machineManifestSchema, input, context);
