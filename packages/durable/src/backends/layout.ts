import { join, resolve } from 'node:path';

const runIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export const isValidRunId = (runId: string): boolean => runIdPattern.test(runId);

export const assertValidRunId = (runId: string): string => {
  if (!isValidRunId(runId)) {
    throw new Error(
      `Invalid runId "${runId}": must match ${runIdPattern.source} without path separators`,
    );
  }
  return runId;
};

export class RunLayout {
  readonly #runsDir: string;

  public constructor(runsDir: string) {
    this.#runsDir = resolve(runsDir);
  }

  public get runsDir(): string {
    return this.#runsDir;
  }

  public runDir(runId: string): string {
    return join(this.#runsDir, assertValidRunId(runId));
  }

  public checkpointFile(runId: string): string {
    return join(this.runDir(runId), 'checkpoint.json');
  }

  public effectsFile(runId: string): string {
    return join(this.runDir(runId), 'effects.json');
  }

  public traceFile(runId: string): string {
    return join(this.runDir(runId), 'trace.jsonl');
  }

  public metaFile(runId: string): string {
    return join(this.runDir(runId), 'meta.json');
  }

  public indexFile(): string {
    return join(this.#runsDir, 'index.json');
  }

  public requestsFile(): string {
    return join(this.#runsDir, 'requests.json');
  }
}
