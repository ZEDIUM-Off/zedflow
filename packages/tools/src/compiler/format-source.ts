import ts from 'typescript';

const formatting: ts.FormatCodeSettings = {
  indentSize: 2,
  tabSize: 2,
  convertTabsToSpaces: true,
  newLineCharacter: '\n',
  semicolons: ts.SemicolonPreference.Insert,
  insertSpaceAfterCommaDelimiter: true,
  insertSpaceBeforeAndAfterBinaryOperators: true,
  insertSpaceAfterKeywordsInControlFlowStatements: true,
  insertSpaceAfterOpeningAndBeforeClosingNonemptyBraces: true,
};

const formattingHost = (source: string): ts.LanguageServiceHost => ({
  getCompilationSettings: () => ({ target: ts.ScriptTarget.ES2023, noLib: true, types: [] }),
  getScriptFileNames: () => ['source.ts'],
  getScriptVersion: () => '0',
  getScriptSnapshot: (name) =>
    name === 'source.ts' ? ts.ScriptSnapshot.fromString(source) : undefined,
  getCurrentDirectory: () => '/',
  getDefaultLibFileName: () => '',
  readFile: (name) => (name === 'source.ts' ? source : undefined),
  fileExists: (name) => name === 'source.ts',
});

/** Formats original TypeScript, including async-body snippets, without evaluating it. */
export const formatSource = (source: string): string => {
  const service = ts.createLanguageService(formattingHost(source));
  try {
    const edits = service.getFormattingEditsForDocument('source.ts', formatting);
    return edits
      .sort((a, b) => b.span.start - a.span.start)
      .reduce(
        (text, edit) =>
          text.slice(0, edit.span.start) +
          edit.newText +
          text.slice(edit.span.start + edit.span.length),
        source,
      );
  } finally {
    service.dispose();
  }
};
