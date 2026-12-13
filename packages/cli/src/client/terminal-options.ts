import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { sep } from 'node:path';
import type { TuiAuthCapability, TuiOptions } from '@zf/tui';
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

const initialPrompt = (flags: CliFlags): string | undefined => {
  if (flags.attach || flags.resume) {
    return undefined;
  }
  const prompt = flags.prompt ?? inputFor(flags.input)['prompt'];
  return typeof prompt === 'string' ? prompt : undefined;
};

export const terminalOptions = (
  flags: CliFlags,
  cwd: string,
  signal: AbortSignal,
  localAuth?: TuiAuthCapability,
): TuiOptions => {
  const isLocal = flags.connect === undefined && flags.project === undefined;
  const location = isLocal ? localLabel(cwd) : (flags.project ?? 'project');
  const prompt = initialPrompt(flags);
  return {
    signal,
    location,
    ...(prompt !== undefined ? { initialPrompt: prompt } : {}),
    ...(isLocal && localAuth !== undefined ? { auth: localAuth } : {}),
  };
};
