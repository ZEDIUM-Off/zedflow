import { z } from 'zod';
import { type ConfigIssueContext, parseWithSchema } from './errors.ts';

export const thinkingLevelSchema = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']);

export const modelRefSchema = z
  .object({
    provider: z.string().min(1),
    id: z.string().min(1),
  })
  .strict();

export const durableSettingsSchema = z
  .object({
    mode: z.enum(['durable', 'ephemeral']).default('durable'),
    dir: z.string().min(1).optional(),
    restartLimit: z.number().int().positive().optional(),
  })
  .strict();

export const packageCategorySchema = z.enum(['machines', 'tools', 'actors']);

export const packageSourceObjectSchema = z
  .object({
    source: z.string().min(1),
    machines: z.array(z.string().min(1)).optional(),
    tools: z.array(z.string().min(1)).optional(),
    actors: z.array(z.string().min(1)).optional(),
  })
  .strict();

export const packageSourceSchema = z.union([z.string().min(1), packageSourceObjectSchema]);

export const categorizedPackagesSchema = z
  .object({
    machines: z.array(packageSourceSchema).optional(),
    tools: z.array(packageSourceSchema).optional(),
    actors: z.array(packageSourceSchema).optional(),
  })
  .strict();

export const packagesConfigSchema = z.union([
  categorizedPackagesSchema,
  z.array(packageSourceSchema),
]);

export const authProfileMapSchema = z.record(z.string().min(1), z.string().min(1));

export const settingsFileSchema = z
  .object({
    model: modelRefSchema.optional(),
    thinking: thinkingLevelSchema.optional(),
    tools: z.array(z.string().min(1)).optional(),
    durable: durableSettingsSchema.optional(),
    authProfile: z.string().min(1).optional(),
    auth: authProfileMapSchema.optional(),
    packages: packagesConfigSchema.optional(),
    defaults: z.record(z.string(), z.unknown()).optional(),
    machines: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export type ThinkingLevel = z.output<typeof thinkingLevelSchema>;
export type ModelRef = z.output<typeof modelRefSchema>;
export type DurableSettings = z.output<typeof durableSettingsSchema>;
export type PackageSourceObject = z.output<typeof packageSourceObjectSchema>;
export type PackageSource = z.output<typeof packageSourceSchema>;
export type CategorizedPackages = z.output<typeof categorizedPackagesSchema>;
export type PackagesConfig = z.output<typeof packagesConfigSchema>;
export type AuthProfileMap = z.output<typeof authProfileMapSchema>;
export type SettingsFile = z.output<typeof settingsFileSchema>;

export const parseSettingsFile = (input: unknown, context: ConfigIssueContext = {}): SettingsFile =>
  parseWithSchema(settingsFileSchema, input, context);
