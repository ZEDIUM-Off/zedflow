import { readFileSync } from 'node:fs';
import { registerHooks, type LoadHookSync } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformToolModuleSource } from '@zf/tools';

// Only the packaged CLI injects this allowlist, derived from workspace package exports.
declare const __ZF_CLI_MODULES__: Readonly<Record<string, string>>;
const installed = new Map(
  Object.entries(typeof __ZF_CLI_MODULES__ === 'undefined' ? {} : __ZF_CLI_MODULES__),
);
const LOADER_URL = import.meta.url;
let hooksRegistered = false;
let schemaCacheDir: string;

const isBareSpecifier = (specifier: string): boolean =>
  !['.', '/', 'file:', 'node:'].some((prefix) => specifier.startsWith(prefix));

export const ensureModuleHooks = (cacheDir = join(process.cwd(), '.zedflow', 'cache')): void => {
  schemaCacheDir = join(cacheDir, 'tool-schemas');
  if (hooksRegistered) {
    return;
  }
  hooksRegistered = true;
  registerHooks({
    resolve: (specifier, context, nextResolve) => {
      const entry = installed.get(specifier);
      if (entry) {
        return nextResolve(new URL(entry, LOADER_URL).href, context);
      }
      try {
        return nextResolve(specifier, context);
      } catch (error: unknown) {
        if (isBareSpecifier(specifier) && context.parentURL !== LOADER_URL) {
          return nextResolve(specifier, { ...context, parentURL: LOADER_URL });
        }
        throw error;
      }
    },
    load: loadToolModule,
  });
};

const loadToolModule: LoadHookSync = (url, context, nextLoad) => {
  if (!url.startsWith('file:') || !new URL(url).pathname.endsWith('.ts')) {
    return nextLoad(url, context);
  }
  const file = fileURLToPath(url);
  const source = readFileSync(file, 'utf8');
  if (!source.includes('defineTool')) {
    return nextLoad(url, context);
  }
  const transformed = transformToolModuleSource(file, source, { cacheDir: schemaCacheDir });
  return { format: 'module-typescript', source: transformed.code, shortCircuit: true };
};
