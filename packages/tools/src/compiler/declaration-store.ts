import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const libraryDirectory = dirname(ts.getDefaultLibFilePath({}));
const libraries = new Map<string, string>();
const declarationFile = /\.d\.(?:ts|mts|cts)$/;

/** Disk reads are only available to trusted declaration resolution, never user resolution. */
export class DeclarationStore {
  readonly #texts = new Map<string, string>();
  readonly #options: ts.CompilerOptions;
  readonly #resolutionCache: ts.ModuleResolutionCache;

  public constructor(options: ts.CompilerOptions) {
    this.#options = options;
    this.#resolutionCache = ts.createModuleResolutionCache(process.cwd(), (name) => name, options);
  }

  public readFile = (name: string): string | undefined => {
    if (!this.allowed(name)) {
      return undefined;
    }
    const cache = name.startsWith(libraryDirectory + '/') ? libraries : this.#texts;
    const previous = cache.get(name);
    if (previous !== undefined) {
      return previous;
    }
    const text = ts.sys.readFile(name);
    if (text !== undefined) {
      cache.set(name, text);
    }
    return text;
  };

  public realpath = (path: string): string => ts.sys.realpath?.(path) ?? path;

  public fileExists = (name: string): boolean => this.allowed(name) && ts.sys.fileExists(name);

  public resolve(specifier: string, containing: string): ts.ResolvedModuleFull | undefined {
    if (specifier.includes(':') || specifier.startsWith('/') || specifier.includes('\\')) {
      return undefined;
    }
    const anchors = containing.includes('/node_modules/')
      ? [containing]
      : [resolve(process.cwd(), '__codecall_types__.ts'), fileURLToPath(import.meta.url)];
    for (const anchor of anchors) {
      const result = ts.resolveModuleName(
        specifier,
        anchor,
        this.#options,
        this,
        this.#resolutionCache,
      ).resolvedModule;
      if (result && declarationFile.test(result.resolvedFileName)) {
        return result;
      }
    }
    return undefined;
  }

  private allowed(name: string): boolean {
    const normalized = resolve(name);
    if (normalized.startsWith(libraryDirectory + '/')) {
      return /^lib\.(?:es[\w.]*|decorators(?:\.legacy)?)\.d\.ts$/.test(
        normalized.slice(libraryDirectory.length + 1),
      );
    }
    return (
      normalized.includes('/node_modules/') &&
      (declarationFile.test(normalized) || normalized.endsWith('/package.json'))
    );
  }
}
