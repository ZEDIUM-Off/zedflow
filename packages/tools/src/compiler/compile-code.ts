import ts from 'typescript';
import { bundle } from './bundle.ts';
import { inspectSource } from './inspect.ts';
import { sourceDiagnostics } from './source-policy.ts';
import type { CompileCodeInput, CompileCodeResult } from './types.ts';
import { VirtualProject } from './virtual-project.ts';

const formatDiagnostic = (diagnostic: ts.Diagnostic, project: VirtualProject): string => {
  const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
  const document = diagnostic.file ? project.documents.get(diagnostic.file.fileName) : undefined;
  if (document) {
    return `${document.location(diagnostic.start ?? 0)} TS${diagnostic.code}: ${message}`;
  }
  if (diagnostic.file?.fileName.endsWith('/contract.ts')) {
    return `${project.input.entry}:1:1 TS${diagnostic.code}: Entry must export main() returning a Promise: ${message}`;
  }
  const name = diagnostic.file?.fileName.replace('/__codecall__/__trusted__/', '<declarations>/');
  return `${name ? name + ': ' : ''}TS${diagnostic.code}: ${message}`;
};

// Installed declarations are trusted dependencies; virtual declarations remain strictly checked.
const collectDiagnostics = (
  program: ts.Program | undefined,
  project: VirtualProject,
): readonly string[] => {
  if (!program) {
    return ['Unable to create virtual TypeScript program.'];
  }
  const files = program
    .getSourceFiles()
    .filter((file) => file.fileName.startsWith('/__codecall__/'));
  const diagnostics = [
    ...program.getOptionsDiagnostics(),
    ...program.getGlobalDiagnostics(),
    ...files.flatMap((file) => [
      ...program.getSyntacticDiagnostics(file),
      ...program.getSemanticDiagnostics(file),
    ]),
  ];
  return diagnostics.map((diagnostic) => formatDiagnostic(diagnostic, project));
};

export const compileCode = (input: CompileCodeInput): CompileCodeResult => {
  const project = new VirtualProject(input);
  const policy = [
    ...project.errors,
    ...[...project.documents.values()].flatMap((document) =>
      sourceDiagnostics(document, document.name === project.entry && input.snippet === true),
    ),
  ];
  if (policy.length) {
    return {
      diagnostics: policy,
      inspect: () => 'Inspection unavailable: source policy validation failed.',
    };
  }
  const service = ts.createLanguageService(project.host(), ts.createDocumentRegistry());
  const program = service.getProgram();
  const diagnostics = collectDiagnostics(program, project);
  const inspect: CompileCodeResult['inspect'] = (query) => inspectSource(service, project, query);
  return diagnostics.length
    ? { diagnostics, inspect }
    : { code: bundle(project), diagnostics, inspect };
};
