import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { sep } from 'node:path';
import type { TuiOptions } from '@zf/tui';
import type { CliFlags } from '../args/parser.ts';
import { inputFor } from './request-data.ts';

const localLabel = (cwd: string): string => {
  const home = homedir();
  const path = cwd.startsWith(home + sep) ? `~${cwd.slice(home.length)}` : cwd;
  try {
    const branch = execFileSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], {
      cwd,
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 500,
      encoding: 'utf8',
    }).trim();
    return branch ? `${path} (${branch})` : path;
  } catch {
    return path;
  }
};

export const terminalOptions = (flags: CliFlags, cwd: string, signal: AbortSignal): TuiOptions => {
  const location =
    flags.connect === undefined && flags.project === undefined
      ? localLabel(cwd)
      : (flags.project ?? 'project');
  const prompt =
    flags.attach || flags.resume ? undefined : (flags.prompt ?? inputFor(flags.input)['prompt']);
  return { signal, location, ...(typeof prompt === 'string' ? { initialPrompt: prompt } : {}) };
};
