export interface CompileCodeInput {
  readonly files: Readonly<Record<string, string>>;
  readonly entry: string;
  /** Trusted ambient declarations. No Node or browser libraries are loaded by default. */
  readonly globals: string;
  /** Only these bare runtime imports are permitted. Declarations may import installed package types. */
  readonly modules: Readonly<
    Record<string, { readonly declaration: string; readonly expression: string }>
  >;
  /** Entry is an async function body (static imports allowed), instead of an exported async main(). */
  readonly snippet?: boolean;
  /** Opt in to additional TypeScript hygiene diagnostics without changing strict execution. */
  readonly lint?: boolean;
  /** Ordered resolution directories for relative entry imports, replacing its physical directory. */
  readonly entryRoots?: readonly string[];
}

export interface InspectQuery {
  readonly file: string;
  /** One-based original source coordinates. */
  readonly line: number;
  readonly column: number;
  readonly kind?: 'type' | 'members';
}

export interface CompileCodeResult {
  readonly code?: string;
  readonly diagnostics: readonly string[];
  readonly inspect: (query: InspectQuery) => string;
}
