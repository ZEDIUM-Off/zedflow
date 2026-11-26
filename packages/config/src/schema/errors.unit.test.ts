import { describe, expect, test } from 'vite-plus/test';
import { z } from 'zod';
import {
  ConfigValidationError,
  formatConfigIssues,
  parseWithSchema,
  toConfigIssues,
} from './errors.ts';

describe('schema/errors', () => {
  test('formats explicit issue lines with scope, file, path, and code', () => {
    const formatted = formatConfigIssues([
      {
        path: 'model.provider',
        message: 'Required',
        code: 'invalid_type',
        scope: 'project',
        file: '.zedflow/settings.zf.json',
      },
    ]);
    expect(formatted).toContain('[project:.zedflow/settings.zf.json]');
    expect(formatted).toContain('model.provider: Required (invalid_type)');
  });

  test('uses <root> when an issue path is empty', () => {
    const formatted = formatConfigIssues([{ path: '', message: 'Bad root', code: 'custom' }]);
    expect(formatted).toBe('<root>: Bad root (custom)');
  });

  test('converts ZodError issues preserving context', () => {
    const schema = z.object({ retries: z.number().int().min(0) });
    const parsed = schema.safeParse({ retries: -2 });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const issues = toConfigIssues(parsed.error, { scope: 'global', file: 'settings.zf.json' });
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({
        path: 'retries',
        scope: 'global',
        file: 'settings.zf.json',
      });
    }
  });

  test('parseWithSchema returns validated output and throws ConfigValidationError on failure', () => {
    const schema = z.object({ name: z.string().min(1) });
    expect(parseWithSchema(schema, { name: 'agent' })).toEqual({ name: 'agent' });
    expect(() => parseWithSchema(schema, { name: '' }, { scope: 'cli' })).toThrowError(
      ConfigValidationError,
    );
  });
});
