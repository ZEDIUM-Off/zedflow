import { posix } from 'node:path';
import ts from 'typescript';

export const virtualRoot = '/__codecall__/';

export const fileName = (name: string): string | undefined => {
  if (!name || name.startsWith('/') || name.includes('\\') || name.includes(':')) {
    return undefined;
  }
  const normalized = posix.normalize(name);
  return !normalized.startsWith('../') &&
    normalized.endsWith('.ts') &&
    !normalized.endsWith('.d.ts')
    ? virtualRoot + normalized
    : undefined;
};

interface ImportSpan {
  readonly start: number;
  readonly end: number;
  readonly generated: number;
}

const wrapSnippet = (
  source: ts.SourceFile,
): { text: string; prefix: number; imports: ImportSpan[] } => {
  let prefix = '';
  let body = source.text;
  const imports = source.statements.filter(ts.isImportDeclaration).map((statement) => {
    const start = statement.getStart(source);
    const span = { start, end: statement.end, generated: prefix.length };
    prefix += source.text.slice(start, statement.end) + '\n';
    body =
      body.slice(0, start) +
      source.text.slice(start, statement.end).replace(/[^\r\n]/g, ' ') +
      body.slice(statement.end);
    return span;
  });
  prefix += 'export async function main() {\n';
  return { text: prefix + body + '\n}\n', prefix: prefix.length, imports };
};

/** Keeps snippet wrapping invisible to diagnostics and language-service coordinates. */
export class SourceDocument {
  public readonly source: ts.SourceFile;
  public readonly text: string;
  readonly #prefix: number;
  readonly #imports: readonly ImportSpan[];

  public readonly name: string;

  public constructor(name: string, text: string, snippet: boolean) {
    this.name = name;
    this.source = ts.createSourceFile(name, text, ts.ScriptTarget.ES2023, true);
    const wrapped = snippet ? wrapSnippet(this.source) : { text, prefix: 0, imports: [] };
    this.text = wrapped.text;
    this.#prefix = wrapped.prefix;
    this.#imports = wrapped.imports;
  }

  public generatedPosition(line: number, column: number): number | undefined {
    const starts = this.source.getLineStarts();
    const start = starts[line - 1];
    if (!Number.isInteger(line) || !Number.isInteger(column) || start === undefined || column < 1) {
      return undefined;
    }
    const offset = start + column - 1;
    if (offset > (starts[line] ?? this.source.text.length)) {
      return undefined;
    }
    const span = this.#imports.find((item) => offset >= item.start && offset < item.end);
    return span ? span.generated + offset - span.start : this.#prefix + offset;
  }

  public location(generated: number): string {
    const span = this.#imports.find(
      (item) => generated >= item.generated && generated < item.generated + item.end - item.start,
    );
    const offset = span
      ? span.start + generated - span.generated
      : Math.max(0, generated - this.#prefix);
    return this.originalLocation(offset);
  }

  public originalLocation(offset: number): string {
    const position = this.source.getLineAndCharacterOfPosition(
      Math.min(offset, this.source.text.length),
    );
    return `${this.name.slice(virtualRoot.length)}:${position.line + 1}:${position.character + 1}`;
  }
}
