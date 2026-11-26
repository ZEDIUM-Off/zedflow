import { readFile } from 'node:fs/promises';
import type { ZodType } from 'zod';
import { type ConfigScope, ConfigValidationError, parseWithSchema } from '../schema/errors.ts';

const isNotFoundError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const parseJsonText = (raw: string, file: string, scope?: ConfigScope): unknown => {
  try {
    return JSON.parse(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid JSON syntax';
    throw new ConfigValidationError([
      {
        path: '',
        message,
        code: 'invalid_json',
        file,
        ...(scope !== undefined ? { scope } : {}),
      },
    ]);
  }
};

export class JsonConfigLoader {
  readonly #encoding: BufferEncoding;

  public constructor(encoding: BufferEncoding = 'utf8') {
    this.#encoding = encoding;
  }

  public async readOptionalJson(file: string, scope?: ConfigScope): Promise<unknown> {
    try {
      const text = await readFile(file, this.#encoding);
      return parseJsonText(text, file, scope);
    } catch (error) {
      if (isNotFoundError(error)) {
        return undefined;
      }
      throw error;
    }
  }

  public async readOptionalSchema<TOutput>(
    file: string,
    schema: ZodType<TOutput>,
    scope?: ConfigScope,
  ): Promise<TOutput | undefined> {
    const parsed = await this.readOptionalJson(file, scope);
    if (parsed === undefined) {
      return undefined;
    }
    return parseWithSchema(schema, parsed, {
      file,
      ...(scope !== undefined ? { scope } : {}),
    });
  }
}
