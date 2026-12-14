import { z } from 'zod';
import {
  modelCatalogSchema,
  modelSelectionSchema,
  type ModelCatalogConfig,
  type ModelSelection,
} from './model-policy.ts';
import { type ConfigIssueContext, parseWithSchema } from './errors.ts';

export const machineIdSchema = z
  .string()
  .min(1)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'Machine id must use lowercase ASCII letters, digits, or hyphens');

export const thinkingLevelSchema = z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh']);

export const modelRefSchema = z
  .object({
    provider: z.string().min(1),
    id: z.string().min(1),
  })
  .strict();

export const durableSettingsSchema = z
  .object({
    mode: z.enum(['durable', 'ephemeral']).optional(),
    dir: z.string().min(1).optional(),
    restartLimit: z.number().int().positive().optional(),
  })
  .strict();

export const authProfileMapSchema = z.record(z.string().min(1), z.string().min(1));

export interface RegisteredMachineLike {
  readonly id?: string | undefined;
  readonly config?: unknown;
  readonly transition?: unknown;
  readonly createLogic?: unknown;
}

const isRegisteredMachineLike = (value: unknown): value is RegisteredMachineLike => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  if ('id' in value) {
    const id: unknown = Reflect.get(value, 'id');
    return id === undefined || (typeof id === 'string' && id.length > 0);
  }
  return true;
};

export const registeredMachineLikeSchema = z.custom<RegisteredMachineLike>(
  isRegisteredMachineLike,
  { message: 'Expected a machine object with an optional non-empty string id' },
);

const DEFAULT_COMMAND_ERROR =
  'Default command must start with a command name, not a flag or empty string';

const defaultCommandNameSchema = z
  .string({ error: DEFAULT_COMMAND_ERROR })
  .refine((value) => value.length > 0 && !value.startsWith('-') && !/\s/.test(value), {
    message: DEFAULT_COMMAND_ERROR,
  });

export const defaultCommandSchema = z.tuple([defaultCommandNameSchema], z.string()).readonly();

export const zedflowConfigSchema = z
  .object({
    model: z.union([modelRefSchema, z.string().min(1)]).optional(),
    defaultModel: z.union([modelRefSchema, z.string().min(1)]).optional(),
    defaultCommand: defaultCommandSchema.optional(),
    modelCatalog: modelCatalogSchema.optional(),
    modelSelection: modelSelectionSchema.optional(),
    thinking: thinkingLevelSchema.optional(),
    durable: durableSettingsSchema.optional(),
    authProfile: z.string().min(1).optional(),
    auth: authProfileMapSchema.optional(),
    defaults: z.record(z.string(), z.unknown()).optional(),
    roots: z.record(machineIdSchema, z.string().trim().min(1)).optional(),
    machines: z.record(machineIdSchema, registeredMachineLikeSchema).optional(),
    machineConfigs: z.record(machineIdSchema, z.record(z.string(), z.unknown())).optional(),
  })
  .strict();

export type ThinkingLevel = z.output<typeof thinkingLevelSchema>;
export type ModelRef = z.output<typeof modelRefSchema>;
export type DefaultCommand = z.output<typeof defaultCommandSchema>;
export type DurableSettings = z.output<typeof durableSettingsSchema>;
export type DurableSettingsInput = z.input<typeof durableSettingsSchema>;
export type AuthProfileMap = z.output<typeof authProfileMapSchema>;

export interface ZedflowConfig {
  /** Explicit initial selection; legacy model settings remain runtime-selectable. */
  readonly model?: ModelRef | string | undefined;
  /** Used when no explicit model was selected; overrides the built-in agent default. */
  readonly defaultModel?: ModelRef | string | undefined;
  /** Local project default argv when invoked as bare `zf`. Never inherited from global config. */
  readonly defaultCommand?: DefaultCommand | undefined;
  readonly modelCatalog?: ModelCatalogConfig | undefined;
  readonly modelSelection?: ModelSelection | undefined;
  readonly thinking?: ThinkingLevel | undefined;
  readonly durable?: DurableSettings | undefined;
  readonly authProfile?: string | undefined;
  readonly auth?: AuthProfileMap | undefined;
  readonly defaults?: Readonly<Record<string, unknown>> | undefined;
  /** Global host registry. Paths resolve against the global directory. */
  readonly roots?: Readonly<Record<string, string>> | undefined;
  readonly machines?: Readonly<Record<string, RegisteredMachineLike>> | undefined;
  readonly machineConfigs?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
}

export interface ZedflowConfigInput {
  /** Explicit initial selection; legacy model settings remain runtime-selectable. */
  readonly model?: ModelRef | string | undefined;
  /** Used when no explicit model was selected; overrides the built-in agent default. */
  readonly defaultModel?: ModelRef | string | undefined;
  /** Local project default argv when invoked as bare `zf`. Never inherited from global config. */
  readonly defaultCommand?: DefaultCommand | undefined;
  readonly modelCatalog?: ModelCatalogConfig | undefined;
  readonly modelSelection?: ModelSelection | undefined;
  readonly thinking?: ThinkingLevel | undefined;
  readonly durable?: DurableSettingsInput | undefined;
  readonly authProfile?: string | undefined;
  readonly auth?: AuthProfileMap | undefined;
  readonly defaults?: Readonly<Record<string, unknown>> | undefined;
  /** Global host registry. Paths resolve against the global directory. */
  readonly roots?: Readonly<Record<string, string>> | undefined;
  readonly machines?: Readonly<Record<string, RegisteredMachineLike>> | undefined;
  readonly machineConfigs?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
}

export const defineZedflowConfig = <TConfig extends ZedflowConfigInput>(config: TConfig): TConfig =>
  config;

export const parseZedflowConfig = (
  input: unknown,
  context: ConfigIssueContext = {},
): ZedflowConfig => parseWithSchema(zedflowConfigSchema, input, context);
