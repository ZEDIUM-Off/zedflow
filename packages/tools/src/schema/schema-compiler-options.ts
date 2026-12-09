import { dirname } from 'node:path';
import ts from 'typescript';

const DEFAULT_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  exactOptionalPropertyTypes: true,
  noUncheckedIndexedAccess: true,
  allowImportingTsExtensions: true,
  noEmit: true,
  skipLibCheck: true,
};

export const resolveCompilerOptions = (resolvedPath: string): ts.CompilerOptions => {
  const cfg = ts.findConfigFile(
    dirname(resolvedPath),
    (f) => ts.sys.fileExists(f),
    'tsconfig.json',
  );
  if (cfg === undefined) {
    return DEFAULT_OPTIONS;
  }
  const read = ts.readConfigFile(cfg, (f) => ts.sys.readFile(f));
  const config: unknown = read.config;
  if (read.error !== undefined || typeof config !== 'object' || config === null) {
    return DEFAULT_OPTIONS;
  }
  const raw = (config as Record<string, unknown>)['compilerOptions'];
  return { ...ts.convertCompilerOptionsFromJson(raw, dirname(cfg)).options, ...DEFAULT_OPTIONS };
};
