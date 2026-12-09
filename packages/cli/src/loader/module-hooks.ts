import { readFileSync } from 'node:fs';
import { registerHooks, type LoadHookSync } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transformToolModuleSource } from '@zf/tools';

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
