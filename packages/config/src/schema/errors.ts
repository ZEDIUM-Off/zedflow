import type { ZodError, ZodType } from 'zod';

export type ConfigScope = 'builtin' | 'global' | 'project' | 'cli' | 'env';

export interface ConfigIssueContext {
  readonly file?: string;
  readonly scope?: ConfigScope;
}

export interface ConfigIssue {
  readonly path: string;
  readonly message: string;
  readonly code: string;
  readonly file?: string;
  readonly scope?: ConfigScope;
}

const formatIssueLine = (issue: ConfigIssue): string => {
  const origin = [issue.scope, issue.file].filter((part): part is string => Boolean(part));
  const prefix = origin.length > 0 ? `[${origin.join(':')}] ` : '';
  const path = issue.path || '<root>';
  return `${prefix}${path}: ${issue.message} (${issue.code})`;
};

export const formatConfigIssues = (issues: readonly ConfigIssue[]): string =>
  issues.map(formatIssueLine).join('\n');

export const toConfigIssues = (
  error: ZodError,
  context: ConfigIssueContext = {},
): readonly ConfigIssue[] =>
  error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
    code: issue.code,
    ...(context.file !== undefined ? { file: context.file } : {}),
    ...(context.scope !== undefined ? { scope: context.scope } : {}),
  }));

export class ConfigValidationError extends Error {
  public readonly issues: readonly ConfigIssue[];

  public constructor(issues: readonly ConfigIssue[], title = 'Invalid configuration') {
    super(`${title}:\n${formatConfigIssues(issues)}`);
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

export const parseWithSchema = <TOutput>(
  schema: ZodType<TOutput>,
  input: unknown,
  context: ConfigIssueContext = {},
): TOutput => {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ConfigValidationError(toConfigIssues(result.error, context));
  }
  return result.data;
};
