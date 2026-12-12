import ts from 'typescript';
import type { SourceDocument } from './source-document.ts';

const directivePattern =
  /@ts-(?:ignore|expect-error|nocheck)|<\s*(?:reference|amd-module|amd-dependency)\b/i;

const commentDiagnostics = (document: SourceDocument): string[] => {
  const comments = new Map<number, ts.CommentRange>();
  const text = document.source.text;
  const visit = (node: ts.Node): void => {
    for (const range of [
      ...(ts.getLeadingCommentRanges(text, node.pos) ?? []),
      ...(ts.getTrailingCommentRanges(text, node.pos) ?? []),
    ]) {
      comments.set(range.pos, range);
    }
    ts.forEachChild(node, visit);
  };
  visit(document.source);
  const diagnostics = [...comments.values()]
    .filter((range) => directivePattern.test(text.slice(range.pos, range.end)))
    .map(
      (range) => `${document.originalLocation(range.pos)}: compiler directives are not allowed.`,
    );
  return diagnostics;
};

const topLevelAwait = (node: ts.Node): boolean =>
  ts.isAwaitExpression(node) || (ts.isForOfStatement(node) && node.awaitModifier !== undefined);

const forbiddenImport = (node: ts.Node): string | undefined => {
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return 'Dynamic imports are not allowed.';
  }
  if (ts.isImportEqualsDeclaration(node) || ts.isMetaProperty(node)) {
    return 'Import assignments and import.meta are not allowed.';
  }
  return undefined;
};

const forbiddenNode = (
  node: ts.Node,
  functionDepth: number,
  snippet: boolean,
): string | undefined => {
  const importError = forbiddenImport(node);
  if (importError) {
    return importError;
  }
  if (ts.isIdentifier(node) && ['require', 'module', 'exports'].includes(node.text)) {
    return `The CommonJS binding '${node.text}' is reserved.`;
  }
  if (!snippet && functionDepth === 0 && topLevelAwait(node)) {
    return 'Top-level await is supported only in snippet mode; use async main().';
  }
  return undefined;
};

export const sourceDiagnostics = (
  document: SourceDocument,
  snippet: boolean,
): readonly string[] => {
  const diagnostics = commentDiagnostics(document);
  const visit = (node: ts.Node, depth: number): void => {
    const message = forbiddenNode(node, depth, snippet);
    if (message) {
      const position = document.source.getLineAndCharacterOfPosition(
        node.getStart(document.source),
      );
      diagnostics.push(
        `${document.name.replace('/__codecall__/', '')}:${position.line + 1}:${position.character + 1}: ${message}`,
      );
    }
    ts.forEachChild(node, (child) => visit(child, depth + (ts.isFunctionLike(node) ? 1 : 0)));
  };
  visit(document.source, 0);
  return diagnostics;
};
