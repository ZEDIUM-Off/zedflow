import { join, resolve } from 'node:path';
import {
  extractToolSchemas,
  mayContainDefineTool,
  type ToolSchemaExtractor,
} from './extract-tool-schemas.ts';
import {
  computeSchemaCacheKey,
  TOOL_SCHEMA_EXTRACTOR_VERSION,
  ToolSchemaCache,
} from './schema-cache.ts';

export interface ToolTransformOptions {
  readonly cacheDir?: string;
  readonly cwd?: string;
  readonly disableCache?: boolean;
  readonly extractor?: ToolSchemaExtractor;
}

export interface ToolTransformResult {
  readonly code: string;
  readonly transformed: boolean;
  readonly fromCache: boolean;
}

export interface ZedflowToolSchemaPlugin {
  readonly name: string;
  readonly enforce: 'pre';
  readonly transform: (
    code: string,
    id: string,
  ) => { readonly code: string; readonly map: null } | undefined;
}

const TS_MODULE_PATTERN = /\.(?:ts|tsx|mts)$/;

const stripQuery = (id: string): string => {
  const queryIndex = id.indexOf('?');
  return queryIndex >= 0 ? id.slice(0, queryIndex) : id;
};

const isEligibleModuleId = (id: string): boolean => {
  if (id.startsWith('\0') || id.includes('node_modules')) {
    return false;
  }
  const cleanId = stripQuery(id);
  return TS_MODULE_PATTERN.test(cleanId) && !cleanId.endsWith('.d.ts');
};

const resolveCacheSlot = (
  resolved: string,
  source: string,
  options: ToolTransformOptions,
): { readonly cache: ToolSchemaCache; readonly key: string } | undefined => {
  if (options.disableCache === true) {
    return undefined;
  }
  const cacheDir =
    options.cacheDir ?? join(options.cwd ?? process.cwd(), '.zedflow', 'cache', 'tool-schemas');
  const cache = new ToolSchemaCache({ cacheDir });
  const key = computeSchemaCacheKey(resolved, source);
  return { cache, key };
};

export const transformToolModuleSource = (
  filePath: string,
  source: string,
  options: ToolTransformOptions = {},
): ToolTransformResult => {
  if (!mayContainDefineTool(source)) {
    return { code: source, transformed: false, fromCache: false };
  }
  const resolved = resolve(filePath);
  const slot = resolveCacheSlot(resolved, source, options);
  const cached = slot?.cache.get(slot.key);
  if (cached !== undefined) {
    return { code: cached.code, transformed: cached.transformed, fromCache: true };
  }
  const extracted =
    options.extractor !== undefined
      ? options.extractor.extract(resolved, source)
      : extractToolSchemas(resolved, source);
  if (extracted.transformed) {
    slot?.cache.set(slot.key, {
      version: TOOL_SCHEMA_EXTRACTOR_VERSION,
      code: extracted.code,
      transformed: true,
      dependencies: extracted.dependencies,
    });
  }
  return { code: extracted.code, transformed: extracted.transformed, fromCache: false };
};

export const zedflowToolSchemaPlugin = (
  options: ToolTransformOptions = {},
): ZedflowToolSchemaPlugin => ({
  name: 'zedflow-tool-schema',
  enforce: 'pre',
  transform: (code: string, id: string) => {
    if (!isEligibleModuleId(id) || !mayContainDefineTool(code)) {
      return undefined;
    }
    const result = transformToolModuleSource(stripQuery(id), code, options);
    return result.transformed ? { code: result.code, map: null } : undefined;
  },
});
