import { z, type ZodType } from 'zod';
import { type ConfigIssueContext, parseWithSchema } from './errors.ts';

export interface DefineConfigInput<TOutput, TInput = TOutput> {
  readonly schema: ZodType<TOutput, TInput>;
  readonly defaults?: Partial<TInput>;
}

export interface ConfigContract<TOutput, TInput = TOutput> {
  readonly schema: ZodType<TOutput, TInput>;
  readonly defaults: Readonly<Partial<TInput>>;
  readonly parse: (input: unknown, context?: ConfigIssueContext) => TOutput;
  readonly toJsonSchema: () => Record<string, unknown>;
}

export const defineConfig = <TOutput, TInput = TOutput>(
  input: DefineConfigInput<TOutput, TInput>,
): ConfigContract<TOutput, TInput> => {
  const defaults = Object.freeze({ ...input.defaults });
  return Object.freeze({
    schema: input.schema,
    defaults,
    parse: (raw: unknown, context?: ConfigIssueContext): TOutput =>
      parseWithSchema(input.schema, raw, context),
    toJsonSchema: (): Record<string, unknown> => z.toJSONSchema(input.schema),
  });
};
