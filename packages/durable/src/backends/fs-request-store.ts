import { randomBytes } from 'node:crypto';
import { link, mkdir, open, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { JsonConfigLoader } from '@zf/config';
import {
  isRequestAdmissionRecord,
  type RequestAdmissionRecord,
  type RequestAdmissionResult,
} from './contract.ts';
import { hasErrorCode } from './fs-files.ts';
import type { RunLayout } from './layout.ts';

const parseAdmission = (parsed: unknown, file: string): RequestAdmissionRecord => {
  if (!isRequestAdmissionRecord(parsed)) {
    throw new Error(`Invalid request admission record in "${file}"`);
  }
  return parsed;
};

// Publish only complete records: creating the final name with wx exposes an empty file first.
const publishAdmission = async (file: string, record: RequestAdmissionRecord): Promise<boolean> => {
  const temp = join(dirname(file), `.tmp-${basename(file)}-${randomBytes(8).toString('hex')}.json`);
  const handle = await open(temp, 'wx');
  try {
    try {
      await handle.writeFile(JSON.stringify(record), 'utf8');
    } finally {
      await handle.close();
    }
    await link(temp, file);
    return true;
  } catch (error) {
    if (hasErrorCode(error, 'EEXIST')) {
      return false;
    }
    throw error;
  } finally {
    await unlink(temp);
  }
};

export class FsRequestStore {
  readonly #layout: RunLayout;
  readonly #loader: JsonConfigLoader;

  public constructor(layout: RunLayout, loader: JsonConfigLoader) {
    this.#layout = layout;
    this.#loader = loader;
  }

  public async loadRequest(scopeKey: string): Promise<RequestAdmissionRecord | undefined> {
    const file = this.#layout.requestFile(scopeKey);
    const parsed = await this.#loader.readOptionalJson(file);
    return parsed === undefined ? undefined : parseAdmission(parsed, file);
  }

  public async admitRequest(
    scopeKey: string,
    record: RequestAdmissionRecord,
  ): Promise<RequestAdmissionResult> {
    const valid = parseAdmission(record, scopeKey);
    const file = this.#layout.requestFile(scopeKey);
    await mkdir(this.#layout.requestsDir(), { recursive: true });
    const admitted = await publishAdmission(file, valid);
    return {
      admitted,
      record: admitted
        ? { ...valid }
        : parseAdmission(await this.#loader.readOptionalJson(file), file),
    };
  }
}
