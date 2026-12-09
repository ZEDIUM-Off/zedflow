import { mergeRecords, type ModelRef, parseSetFlags } from '@zf/config';
import type { CliFlags } from '../args/parser.ts';
import { isRecord } from '../loader/ts-loader.ts';
import { filterMachineConfig } from './machine-config.ts';
import type { ResolvedRunEnvironment } from './run-runtime.ts';

export const parseModelFlag = (raw: string): ModelRef => {
  const slash = raw.indexOf('/');
  const provider = slash > 0 ? raw.slice(0, slash).trim() : '';
  const id = slash > 0 ? raw.slice(slash + 1).trim() : '';
  if (provider.length === 0 || id.length === 0) {
    throw new Error(`Invalid --model "${raw}": expected "provider/modelId"`);
  }
  return { provider, id };
};

const parseConfigJson = (raw: string | undefined): Record<string, unknown> => {
  if (raw === undefined) {
    return {};
  }
  const parsed: unknown = JSON.parse(raw);
  if (!isRecord(parsed)) {
    throw new Error('--config must be a JSON object');
  }
  return parsed;
};

export const buildCliOverrides = (flags: CliFlags): Record<string, unknown> => ({
  ...mergeRecords(parseSetFlags(flags.sets), parseConfigJson(flags.config)),
  ...(flags.model !== undefined ? { model: parseModelFlag(flags.model) } : {}),
  ...(flags.thinking !== undefined ? { thinking: flags.thinking } : {}),
});

export const buildMachineInput = (
  env: ResolvedRunEnvironment,
  flags: CliFlags,
): Record<string, unknown> => ({
  ...filterMachineConfig(env.config, env.configSchema),
  tools: env.tools,
  ...(flags.prompt !== undefined ? { prompt: flags.prompt } : {}),
});
