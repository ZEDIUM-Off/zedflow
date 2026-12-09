import { resolve } from 'node:path';
import ts from 'typescript';
import { resolveCompilerOptions } from './schema-compiler-options.ts';
import { collectSchemaDependencies, type SchemaDependency } from './schema-cache.ts';
import {
  extractSymbolDescription,
  type JsonSchemaObject,
  ToolSchemaExtractionError,
  typeToJsonSchema,
} from './type-to-json-schema.ts';

export interface ExtractToolSchemasResult {
  readonly code: string;
  readonly transformed: boolean;
  readonly toolCount: number;
  readonly dependencies: readonly SchemaDependency[];
}

interface DefineToolTarget {
  readonly objectLiteral: ts.ObjectLiteralExpression;
  readonly runProperty: ts.ObjectLiteralElementLike;
  readonly needsInput: boolean;
  readonly needsOutput: boolean;
}

export const mayContainDefineTool = (source: string): boolean => source.includes('defineTool');

const isDefineToolCall = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) &&
  ((ts.isIdentifier(node.expression) && node.expression.text === 'defineTool') ||
    (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'defineTool'));

const findProperty = (
  obj: ts.ObjectLiteralExpression,
  names: readonly string[],
): ts.ObjectLiteralElementLike | undefined =>
  obj.properties.find(
    (p) =>
      p.name !== undefined &&
      (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) &&
      names.includes(p.name.text),
  );

const toDefineToolTarget = (node: ts.Node): DefineToolTarget | undefined => {
  const arg = isDefineToolCall(node) ? node.arguments[0] : undefined;
  if (arg === undefined || !ts.isObjectLiteralExpression(arg)) {
    return undefined;
  }
  const runProperty = findProperty(arg, ['run']);
  const needsInput = findProperty(arg, ['input', '__compiledInputSchema']) === undefined;
  const needsOutput = findProperty(arg, ['output', '__compiledOutputSchema']) === undefined;
  return runProperty !== undefined && (needsInput || needsOutput)
    ? { objectLiteral: arg, runProperty, needsInput, needsOutput }
    : undefined;
};

const resolveRunSignature = (
  checker: ts.TypeChecker,
  prop: ts.ObjectLiteralElementLike,
): ts.Signature | undefined => {
  if (ts.isMethodDeclaration(prop)) {
    return checker.getSignatureFromDeclaration(prop);
  }
  if (ts.isPropertyAssignment(prop)) {
    return ts.isArrowFunction(prop.initializer) || ts.isFunctionExpression(prop.initializer)
      ? checker.getSignatureFromDeclaration(prop.initializer)
      : checker.getTypeAtLocation(prop.initializer).getCallSignatures()[0];
  }
  return ts.isShorthandPropertyAssignment(prop)
    ? checker.getTypeAtLocation(prop.name).getCallSignatures()[0]
    : undefined;
};

const extractInputSchema = (
  checker: ts.TypeChecker,
  sig: ts.Signature,
  prop: ts.ObjectLiteralElementLike,
  loc: string,
): JsonSchemaObject => {
  const param = sig.parameters[0];
  if (param === undefined) {
    return { type: 'object', properties: {}, additionalProperties: false };
  }
  const type = checker.getTypeOfSymbolAtLocation(param, prop);
  const schema = typeToJsonSchema(checker, type, `${loc}:input`);
  const desc = extractSymbolDescription(checker, param);
  return desc !== undefined && schema['description'] === undefined
    ? { ...schema, description: desc }
    : schema;
};

export class ToolSchemaExtractor {
  readonly #libCache = new Map<string, ts.SourceFile>();
  #programCount = 0;

  public get programCount(): number {
    return this.#programCount;
  }

  public extract(filePath: string, source: string): ExtractToolSchemasResult {
    if (!mayContainDefineTool(source)) {
      return { code: source, transformed: false, toolCount: 0, dependencies: [] };
    }
    const resolved = resolve(filePath);
    const parsed = ts.createSourceFile(resolved, source, ts.ScriptTarget.ES2023, true);
    const targets = this.#collectTargets(parsed);
    if (targets.length === 0) {
      return { code: source, transformed: false, toolCount: 0, dependencies: [] };
    }
    const program = this.#createProgram(resolved, source, parsed);
    const checker = program.getTypeChecker();
    const edits = targets
      .map((t) => this.#buildEdit(parsed, checker, t))
      .sort((a, b) => b[0] - a[0]);
    const code = edits.reduce((s, [p, t]) => `${s.slice(0, p)}${t}${s.slice(p)}`, source);
    return {
      code,
      transformed: true,
      toolCount: targets.length,
      dependencies: collectSchemaDependencies(program),
    };
  }

  #collectTargets(node: ts.Node, out: DefineToolTarget[] = []): DefineToolTarget[] {
    const target = toDefineToolTarget(node);
    if (target !== undefined) {
      out.push(target);
    }
    ts.forEachChild(node, (c) => {
      this.#collectTargets(c, out);
    });
    return out;
  }

  #createProgram(resolved: string, source: string, parsed: ts.SourceFile): ts.Program {
    this.#programCount += 1;
    const options = resolveCompilerOptions(resolved);
    const base = ts.createCompilerHost(options);
    const host: ts.CompilerHost = {
      ...base,
      getSourceFile: (n, v) => (resolve(n) === resolved ? parsed : this.#loadFile(base, n, v)),
      fileExists: (n) => resolve(n) === resolved || base.fileExists(n),
      readFile: (n) => (resolve(n) === resolved ? source : base.readFile(n)),
    };
    return ts.createProgram([resolved], options, host);
  }

  #loadFile(
    host: ts.CompilerHost,
    name: string,
    ver: ts.ScriptTarget | ts.CreateSourceFileOptions,
  ): ts.SourceFile | undefined {
    const libDir = host.getDefaultLibLocation?.() ?? '';
    if (libDir.length === 0 || !name.startsWith(libDir)) {
      return host.getSourceFile(name, ver);
    }
    const file = this.#libCache.get(name) ?? host.getSourceFile(name, ver);
    if (file !== undefined) {
      this.#libCache.set(name, file);
    }
    return file;
  }

  #buildEdit(
    file: ts.SourceFile,
    checker: ts.TypeChecker,
    target: DefineToolTarget,
  ): [number, string] {
    const start = target.objectLiteral.getStart(file);
    const loc = `${file.fileName}:${file.getLineAndCharacterOfPosition(start).line + 1}`;
    const sig = resolveRunSignature(checker, target.runProperty);
    if (sig === undefined) {
      throw new ToolSchemaExtractionError('run', 'Unable to resolve run() signature', loc);
    }
    const ret = sig.getReturnType();
    const inS = target.needsInput
      ? extractInputSchema(checker, sig, target.runProperty, loc)
      : null;
    const outS = target.needsOutput
      ? typeToJsonSchema(checker, checker.getAwaitedType(ret) ?? ret, `${loc}:output`)
      : null;
    const parts = [
      ...(inS !== null ? [`__compiledInputSchema: ${JSON.stringify(inS)}`] : []),
      ...(outS !== null ? [`__compiledOutputSchema: ${JSON.stringify(outS)}`] : []),
    ];
    const comma = target.objectLiteral.properties.length > 0 ? ',' : '';
    return [start + 1, ` ${parts.join(', ')}${comma}`];
  }
}

const defaultExtractor = new ToolSchemaExtractor();

export const extractToolSchemas = (filePath: string, source: string): ExtractToolSchemasResult =>
  defaultExtractor.extract(filePath, source);
