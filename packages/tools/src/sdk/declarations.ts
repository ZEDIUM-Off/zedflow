import { resolve } from 'node:path';
import ts from 'typescript';
import { schemaToType } from '@earendil-works/pi-codemode/declarations';
import { typeToJsonSchema, type JsonSchemaObject } from '../schema/type-to-json-schema.ts';

export interface SdkMethod {
  readonly group: string;
  readonly name: string;
  readonly description: string;
  readonly details?: string;
  readonly inputSchema: JsonSchemaObject;
  readonly nativeType: string;
  readonly keys: readonly string[];
}

const blocked = new Set([
  'operationName',
  'query',
  'headers',
  'request',
  'mediaType',
  'baseUrl',
  'url',
  'method',
  'auth',
  '__proto__',
  'prototype',
  'constructor',
]);

const propertySchema = (checker: ts.TypeChecker, type: ts.Type): JsonSchemaObject => {
  const members = type.isUnion()
    ? type.types.filter((t) => !(t.flags & ts.TypeFlags.Undefined))
    : [type];
  const schemas = members.map((member) => typeToJsonSchema(checker, member));
  return schemas.length === 1 ? (schemas[0] ?? {}) : { anyOf: schemas };
};

const inputSchema = (checker: ts.TypeChecker, type: ts.Type): JsonSchemaObject => {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const prop of type.getProperties().filter((p) => !blocked.has(p.name))) {
    try {
      properties[prop.name] = propertySchema(checker, checker.getTypeOfSymbol(prop));
    } catch (error) {
      if (!(prop.flags & ts.SymbolFlags.Optional)) {
        throw error;
      }
      continue;
    }
    if (!(prop.flags & ts.SymbolFlags.Optional)) {
      required.push(prop.name);
    }
  }
  return { type: 'object', properties, required, additionalProperties: false };
};

const readMethod = (
  checker: ts.TypeChecker,
  group: string,
  method: ts.Symbol,
): SdkMethod | undefined => {
  const signature = checker.getTypeOfSymbol(method).getCallSignatures()[0];
  const parameter = signature?.getParameters()[0];
  if (!parameter) {
    return undefined;
  }
  try {
    const schema = inputSchema(
      checker,
      checker.getNonNullableType(checker.getTypeOfSymbol(parameter)),
    );
    return {
      group,
      name: method.name,
      description: ts.displayPartsToString(method.getDocumentationComment(checker)),
      details: methodDetails(checker, signature, schema),
      inputSchema: schema,
      keys: Object.keys(schema['properties'] as object),
      nativeType: `Octokit['rest'][${JSON.stringify(group)}][${JSON.stringify(method.name)}]`,
    };
  } catch {
    // Non-JSON required parameters (uploads, streams, callbacks) are not callable.
    return undefined;
  }
};

export const readOctokitMethods = (): readonly SdkMethod[] => {
  const file = resolve('.artifacts/sdk-declarations.ts');
  const options: ts.CompilerOptions = {
    strict: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  };
  const host = ts.createCompilerHost(options);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (name, language, onError, create) =>
    name === file
      ? ts.createSourceFile(
          file,
          `import type {Octokit} from 'octokit'; type Rest = Octokit['rest'];`,
          options.target ?? ts.ScriptTarget.ESNext,
          true,
        )
      : original(name, language, onError, create);
  const program = ts.createProgram([file], options, host);
  const source = program.getSourceFile(file);
  const alias = source?.statements.find(ts.isTypeAliasDeclaration);
  if (!alias || program.getSemanticDiagnostics(source).length) {
    throw new Error(
      'SDK binding requires resolvable octokit TypeScript declarations from process.cwd()',
    );
  }
  return methodsFromType(program.getTypeChecker(), alias);
};

const methodsFromType = (
  checker: ts.TypeChecker,
  alias: ts.TypeAliasDeclaration,
): readonly SdkMethod[] =>
  checker
    .getTypeAtLocation(alias)
    .getProperties()
    .flatMap((group) =>
      checker
        .getTypeOfSymbol(group)
        .getProperties()
        .flatMap((method) => {
          const entry = readMethod(checker, group.name, method);
          return entry ? [entry] : [];
        }),
    );

export const methodDeclaration = (method: SdkMethod): string => {
  const keys = method.keys.map((key) => JSON.stringify(key)).join(' | ') || 'never';
  const input = `Pick<NonNullable<Parameters<${method.nativeType}>[0]>, ${keys}>`;
  const optional = (method.inputSchema['required'] as readonly string[]).length === 0 ? '?' : '';
  return `(params${optional}: ${input}) => Promise<SdkPage<Awaited<ReturnType<${method.nativeType}>>>>`;
};

export const sdkTypePrelude = `import type { Octokit } from 'octokit';
type SdkData<T> = T extends number ? number | bigint : T extends readonly (infer U)[] ? SdkData<U>[] : T extends object ? { [K in keyof T]: SdkData<T[K]> } : T;
type SdkPage<T extends {status: number; data: unknown}> = {status: T['status']; data: SdkData<T['data']>; headers: {link?: string}};
`;

const methodDetails = (
  checker: ts.TypeChecker,
  signature: ts.Signature,
  schema: JsonSchemaObject,
): string => {
  const response = checker.getAwaitedType(signature.getReturnType());
  const data = response?.getProperty('data');
  const dataType = data
    ? checker.typeToString(
        checker.getTypeOfSymbol(data),
        undefined,
        ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias,
      )
    : 'unknown';
  return `Input: ${schemaToType(schema)}\nResult: { status: number; data: ${dataType}; headers: { link?: string } }\nNative bigint data values are preserved; numeric data types may also be bigint.`;
};
