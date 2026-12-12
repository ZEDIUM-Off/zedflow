import ts from 'typescript';
import { fileName } from './source-document.ts';
import type { InspectQuery } from './types.ts';
import type { VirtualProject } from './virtual-project.ts';

const memberDescription = (checker: ts.TypeChecker, symbol: ts.Symbol, node: ts.Node): string => {
  const optional = symbol.flags & ts.SymbolFlags.Optional ? '?' : '';
  const type = checker.typeToString(
    checker.getTypeOfSymbolAtLocation(symbol, node),
    node,
    ts.TypeFormatFlags.NoTruncation,
  );
  return `${symbol.name}${optional}: ${type}`;
};

const nodeAt = (source: ts.SourceFile, position: number): ts.Node => {
  let found: ts.Node = source;
  const visit = (node: ts.Node): void => {
    if (node.getStart(source) <= position && position < node.end) {
      found = node;
      ts.forEachChild(node, visit);
    }
  };
  visit(source);
  return found;
};

const describeType = (service: ts.LanguageService, name: string, position: number): string => {
  const info = service.getQuickInfoAtPosition(name, position);
  if (!info) {
    return 'No type information at this position.';
  }
  return [ts.displayPartsToString(info.displayParts), ts.displayPartsToString(info.documentation)]
    .filter(Boolean)
    .join('\n');
};

const describeMembers = (service: ts.LanguageService, name: string, position: number): string => {
  const program = service.getProgram();
  const source = program?.getSourceFile(name);
  if (!program || !source) {
    return 'No type information at this position.';
  }
  const checker = program.getTypeChecker();
  const node = nodeAt(source, position);
  return checker
    .getTypeAtLocation(node)
    .getProperties()
    .map((symbol) => memberDescription(checker, symbol, node))
    .sort()
    .join('\n');
};

export const inspectSource = (
  service: ts.LanguageService,
  project: VirtualProject,
  query: InspectQuery,
): string => {
  const name = fileName(query.file);
  const document = name ? project.documents.get(name) : undefined;
  const position = document?.generatedPosition(query.line, query.column);
  if (!document || position === undefined) {
    return 'Invalid virtual file or source position.';
  }
  return query.kind === 'members'
    ? describeMembers(service, document.name, position)
    : describeType(service, document.name, position);
};
