import { randomBytes } from 'node:crypto';
import { chmod, mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

export interface AtomicWriteOptions {
  readonly mode?: number;
  readonly dirMode?: number;
}

export class AtomicConfigWriter {
  readonly #indent: number;

  public constructor(indent = 2) {
    this.#indent = indent;
  }

  public async writeJson(
    file: string,
    value: unknown,
    options: AtomicWriteOptions = {},
  ): Promise<void> {
    const dir = dirname(file);
    await mkdir(dir, {
      recursive: true,
      ...(options.dirMode !== undefined ? { mode: options.dirMode } : {}),
    });
    const temp = join(dir, `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
    const payload = `${JSON.stringify(value, null, this.#indent)}\n`;
    await this.#writeTempAndSwap(temp, file, payload, options.mode);
  }

  async #writeTempAndSwap(
    temp: string,
    target: string,
    payload: string,
    mode?: number,
  ): Promise<void> {
    try {
      await writeFile(temp, payload, {
        encoding: 'utf8',
        ...(mode !== undefined ? { mode } : {}),
      });
      if (mode !== undefined) {
        await chmod(temp, mode);
      }
      await rename(temp, target);
    } catch (error) {
      await unlink(temp).catch(() => undefined);
      throw error;
    }
  }
}
