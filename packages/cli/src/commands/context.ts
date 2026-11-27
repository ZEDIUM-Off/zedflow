import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AuthInteraction } from '@zf/ai';
import type { DiskScope, ScopePaths } from '@zf/config';
import type { KitActors } from '@zf/kit';
import type { CliPresenter } from '../output/presenter.ts';

const execFileAsync = promisify(execFile);

export interface ProcessRunResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type PnpmRunResult = ProcessRunResult;

export interface PnpmRunner {
  readonly run: (args: readonly string[], cwd: string) => Promise<PnpmRunResult>;
}

export interface GitRunner {
  readonly run: (args: readonly string[], cwd: string) => Promise<ProcessRunResult>;
}

export interface CliContext {
  readonly paths: ScopePaths;
  readonly presenter: CliPresenter;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly kitActors?: Partial<KitActors>;
  readonly pnpmRunner?: PnpmRunner;
  readonly gitRunner?: GitRunner;
  readonly authInteraction?: AuthInteraction;
}

const isExecFailure = (
  error: unknown,
): error is { readonly code?: unknown; readonly stdout?: unknown; readonly stderr?: unknown } =>
  typeof error === 'object' && error !== null && ('stdout' in error || 'stderr' in error);

const createBinaryRunner = (binary: string): GitRunner => ({
  run: async (args: readonly string[], cwd: string): Promise<ProcessRunResult> => {
    try {
      const { stdout, stderr } = await execFileAsync(binary, [...args], { cwd });
      return { exitCode: 0, stdout, stderr };
    } catch (error: unknown) {
      if (isExecFailure(error)) {
        return {
          exitCode: typeof error.code === 'number' ? error.code : 1,
          stdout: typeof error.stdout === 'string' ? error.stdout : '',
          stderr: typeof error.stderr === 'string' ? error.stderr : '',
        };
      }
      throw error;
    }
  },
});

export const createDefaultPnpmRunner = (): PnpmRunner => createBinaryRunner('pnpm');

export const createDefaultGitRunner = (): GitRunner => createBinaryRunner('git');

export const parseScopeOption = (raw: string | undefined, fallback: DiskScope): DiskScope => {
  if (raw === undefined) {
    return fallback;
  }
  if (raw === 'global' || raw === 'project') {
    return raw;
  }
  throw new Error(`Invalid scope "${raw}": expected "global" or "project"`);
};
