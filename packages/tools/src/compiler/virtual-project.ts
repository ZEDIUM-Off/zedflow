import { posix } from 'node:path';
import ts from 'typescript';
import { DeclarationStore } from './declaration-store.ts';
import { fileName, SourceDocument, virtualRoot } from './source-document.ts';
import type { CompileCodeInput } from './types.ts';

export const compilerOptions: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2023,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ['lib.es2023.d.ts'],
  types: [],
  strict: true,
  isolatedModules: true,
  exactOptionalPropertyTypes: true,
  noUncheckedIndexedAccess: true,
  noUncheckedSideEffectImports: true,
  noEmitOnError: true,
  allowImportingTsExtensions: true,
  noEmit: true,
  moduleDetection: ts.ModuleDetectionKind.Force,
};

const lintOptions: ts.CompilerOptions = {
  ...compilerOptions,
  noUnusedLocals: true,
  noUnusedParameters: true,
  noFallthroughCasesInSwitch: true,
  noImplicitReturns: true,
  allowUnreachableCode: false,
  allowUnusedLabels: false,
};

export class VirtualProject {
  public readonly documents = new Map<string, SourceDocument>();
  public readonly errors: string[] = [];
  public readonly entry: string;
  readonly #texts = new Map<string, string>();
  readonly #modules = new Map<string, string>();
  readonly #declarations = new DeclarationStore(compilerOptions);
  readonly #snapshots = new Map<string, ts.IScriptSnapshot>();

  public readonly input: CompileCodeInput;

  public constructor(input: CompileCodeInput) {
    this.input = input;
    this.entry = fileName(input.entry) ?? '';
    for (const [name, text] of Object.entries(input.files)) {
      this.addDocument(name, text);
    }
    if (!this.documents.has(this.entry)) {
      this.errors.push('Entry must name a supplied .ts file.');
    }
    this.#texts.set(virtualRoot + '__trusted__/globals.d.ts', input.globals);
    for (const [specifier, module] of Object.entries(input.modules)) {
      const name = `${virtualRoot}__trusted__/module-${this.#modules.size}.d.ts`;
      this.#modules.set(specifier, name);
      this.#texts.set(name, module.declaration + '\nexport {};\n');
    }
    this.#texts.set(
      virtualRoot + '__trusted__/contract.ts',
      `import { main } from ${JSON.stringify(this.entry)}; const result: Promise<unknown> = main(); void result; export {};`,
    );
  }

  public host(): ts.LanguageServiceHost {
    return {
      getCompilationSettings: () => (this.input.lint ? lintOptions : compilerOptions),
      getScriptFileNames: () => [...this.#texts.keys()],
      getScriptVersion: () => '0',
      getScriptSnapshot: this.snapshot,
      getCurrentDirectory: () => virtualRoot,
      getDefaultLibFileName: () => ts.getDefaultLibFilePath(compilerOptions),
      fileExists: (name) => this.#texts.has(name) || this.#declarations.fileExists(name),
      readFile: (name) => this.#texts.get(name) ?? this.#declarations.readFile(name),
      resolveModuleNames: (names, containing) =>
        names.map((name) => this.resolve(name, containing)),
      resolveTypeReferenceDirectives: (names) => names.map(() => undefined),
    };
  }

  public resolve(specifier: string, containing: string): ts.ResolvedModuleFull | undefined {
    const user = this.documents.has(containing);
    const mapped = this.#modules.get(specifier);
    if (user && mapped) {
      return { resolvedFileName: mapped, extension: ts.Extension.Dts };
    }
    if (
      specifier.startsWith('.') ||
      (containing.endsWith('/contract.ts') && specifier === this.entry)
    ) {
      const found = this.localModule(specifier, containing);
      if (found) {
        return { resolvedFileName: found, extension: ts.Extension.Ts };
      }
    }
    return user ? undefined : this.#declarations.resolve(specifier, containing);
  }

  private localModule(specifier: string, containing: string): string | undefined {
    const roots =
      containing === this.entry && specifier.startsWith('.') ? this.input.entryRoots : undefined;
    const bases = roots ? roots.map((root) => virtualRoot + root) : [posix.dirname(containing)];
    for (const dir of bases) {
      const base = posix.resolve(dir, specifier);
      const choices = [base, base + '.ts', base.replace(/\.js$/, '.ts'), base + '/index.ts'];
      const found = choices.find((name) => this.documents.has(name));
      if (found) {
        return found;
      }
    }
    return undefined;
  }

  private readonly snapshot = (name: string): ts.IScriptSnapshot | undefined => {
    const previous = this.#snapshots.get(name);
    if (previous) {
      return previous;
    }
    const text = this.#texts.get(name) ?? this.#declarations.readFile(name);
    if (text === undefined) {
      return undefined;
    }
    const snapshot = ts.ScriptSnapshot.fromString(text);
    this.#snapshots.set(name, snapshot);
    return snapshot;
  };

  private addDocument(name: string, text: string): void {
    const normalized = fileName(name);
    if (
      !normalized ||
      normalized.startsWith(virtualRoot + '__trusted__/') ||
      this.documents.has(normalized)
    ) {
      this.errors.push(`Invalid or duplicate virtual .ts filename: ${name}`);
      return;
    }
    const document = new SourceDocument(
      normalized,
      text,
      normalized === this.entry && this.input.snippet === true,
    );
    this.documents.set(normalized, document);
    this.#texts.set(normalized, document.text);
  }
}
