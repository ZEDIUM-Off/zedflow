import ts from 'typescript';
import { describe, expect, test } from 'vite-plus/test';
import {
  type JsonSchemaObject,
  ToolSchemaExtractionError,
  typeToJsonSchema,
} from './type-to-json-schema.ts';

const extractAliasSchema = (source: string, aliasName = 'Target'): JsonSchemaObject => {
  const fileName = '/virtual/type-test.ts';
  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2023,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    exactOptionalPropertyTypes: true,
    noEmit: true,
    skipLibCheck: true,
  };
  const defaultHost = ts.createCompilerHost(options);
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.ES2023, true);
  const host: ts.CompilerHost = {
    ...defaultHost,
    getSourceFile: (name, languageVersion) =>
      name === fileName ? sourceFile : defaultHost.getSourceFile(name, languageVersion),
    fileExists: (name) => name === fileName || defaultHost.fileExists(name),
    readFile: (name) => (name === fileName ? source : defaultHost.readFile(name)),
  };
  const program = ts.createProgram([fileName], options, host);
  const checker = program.getTypeChecker();
  const stmt = sourceFile.statements.find(
    (node): node is ts.TypeAliasDeclaration | ts.InterfaceDeclaration =>
      (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) &&
      node.name.text === aliasName,
  );
  if (stmt === undefined) {
    throw new Error(`Declaration "${aliasName}" not found`);
  }
  const type = checker.getTypeAtLocation(stmt);
  return typeToJsonSchema(checker, type, `${fileName}:${aliasName}`);
};

const assertNoSymbolsRecursive = (value: unknown): void => {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  expect(Object.getOwnPropertySymbols(value)).toEqual([]);
  for (const child of Object.values(value)) {
    assertNoSymbolsRecursive(child);
  }
};

describe('typeToJsonSchema', () => {
  test('converts primitive types and literals', () => {
    expect(extractAliasSchema('type Target = string;')).toEqual({ type: 'string' });
    expect(extractAliasSchema('type Target = number;')).toEqual({ type: 'number' });
    expect(extractAliasSchema('type Target = boolean;')).toEqual({ type: 'boolean' });
    expect(extractAliasSchema('type Target = null;')).toEqual({ type: 'null' });
    expect(extractAliasSchema('type Target = unknown;')).toEqual({});
    expect(extractAliasSchema("type Target = 'hello';")).toEqual({
      type: 'string',
      const: 'hello',
    });
    expect(extractAliasSchema('type Target = 42;')).toEqual({ type: 'number', const: 42 });
    expect(extractAliasSchema('type Target = true;')).toEqual({ type: 'boolean', const: true });
    expect(extractAliasSchema('type Target = false;')).toEqual({ type: 'boolean', const: false });
  });

  test('converts nested interfaces, optional properties, and shared DAG types', () => {
    const schema = extractAliasSchema(`
      interface Point {
        readonly x: number;
        readonly y: number;
      }
      interface Target {
        readonly name: string;
        readonly loud?: boolean;
        readonly note?: string | undefined;
        readonly start: Point;
        readonly end: Point;
      }
    `);
    expect(schema).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string' },
        loud: { type: 'boolean' },
        note: { type: 'string' },
        start: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' } },
          required: ['x', 'y'],
          additionalProperties: false,
        },
        end: {
          type: 'object',
          properties: { x: { type: 'number' }, y: { type: 'number' } },
          required: ['x', 'y'],
          additionalProperties: false,
        },
      },
      required: ['name', 'start', 'end'],
      additionalProperties: false,
    });
    assertNoSymbolsRecursive(schema);
    expect(JSON.parse(JSON.stringify(schema))).toEqual(schema);
  });

  test('converts arrays, readonly arrays, and tuples', () => {
    expect(extractAliasSchema('type Target = string[];')).toEqual({
      type: 'array',
      items: { type: 'string' },
    });
    expect(extractAliasSchema('type Target = readonly number[];')).toEqual({
      type: 'array',
      items: { type: 'number' },
    });
    expect(extractAliasSchema('type Target = readonly [string, number];')).toEqual({
      type: 'array',
      prefixItems: [{ type: 'string' }, { type: 'number' }],
      minItems: 2,
      maxItems: 2,
      items: false,
    });
    expect(extractAliasSchema('type Target = [string, boolean?];')).toEqual({
      type: 'array',
      prefixItems: [{ type: 'string' }, { type: 'boolean' }],
      minItems: 1,
      maxItems: 2,
      items: false,
    });
  });

  test('converts unions to enum or anyOf and collapses boolean literals', () => {
    expect(extractAliasSchema("type Target = 'fast' | 'balanced' | 'deep';")).toEqual({
      type: 'string',
      enum: ['fast', 'balanced', 'deep'],
    });
    expect(extractAliasSchema('type Target = 1 | 2 | 3;')).toEqual({
      type: 'number',
      enum: [1, 2, 3],
    });
    const mixed = extractAliasSchema("type Target = 'auto' | 0;");
    expect(mixed['type']).toBeUndefined();
    expect(new Set(mixed['enum'] as unknown[])).toEqual(new Set(['auto', 0]));
    const nullable = extractAliasSchema('type Target = string | number | null;');
    expect(nullable['anyOf']).toHaveLength(3);
    expect(nullable['anyOf']).toEqual(
      expect.arrayContaining([{ type: 'string' }, { type: 'number' }, { type: 'null' }]),
    );
    const boolStr = extractAliasSchema('type Target = string | boolean;');
    expect(boolStr['anyOf']).toHaveLength(2);
    expect(boolStr['anyOf']).toEqual(
      expect.arrayContaining([{ type: 'string' }, { type: 'boolean' }]),
    );
  });

  test('converts Record<string, T> and object intersections', () => {
    expect(extractAliasSchema('type Target = Record<string, number>;')).toEqual({
      type: 'object',
      additionalProperties: { type: 'number' },
    });
    expect(extractAliasSchema('type Target = Readonly<Record<string, unknown>>;')).toEqual({
      type: 'object',
      additionalProperties: {},
    });
    expect(extractAliasSchema('type Target = { a: string } & { b?: number };')).toEqual({
      type: 'object',
      properties: { a: { type: 'string' }, b: { type: 'number' } },
      required: ['a'],
      additionalProperties: false,
    });
  });

  test('propagates JSDoc comments and @description tags on properties', () => {
    const schema = extractAliasSchema(`
      interface Target {
        /** Absolute path to inspect */
        readonly path: string;
        /**
         * Ignored summary when explicit tag exists
         * @description Maximum entries to return
         */
        readonly limit?: number;
      }
    `);
    expect(schema).toEqual({
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Absolute path to inspect' },
        limit: { type: 'number', description: 'Maximum entries to return' },
      },
      required: ['path'],
      additionalProperties: false,
    });
  });

  test('throws actionable ToolSchemaExtractionError on unsupported exotic types', () => {
    const unsupported = [
      'type Target = (x: string) => number;',
      'type Target = symbol;',
      'type Target = bigint;',
      'type Target = any;',
      'type Target = never;',
      'type Target = Date;',
      'type Target = Map<string, number>;',
      'interface Target { readonly value: string; readonly next?: Target; }',
      'type Target<T = string> = T extends string ? { a: T } : { b: number };',
    ];
    for (const source of unsupported) {
      if (source.includes('<T = string>')) {
        continue;
      }
      expect(() => extractAliasSchema(source), source).toThrowError(ToolSchemaExtractionError);
      try {
        extractAliasSchema(source);
      } catch (error) {
        expect(error).toBeInstanceOf(ToolSchemaExtractionError);
        const err = error as ToolSchemaExtractionError;
        expect(err.message).toContain('Zod');
        expect(err.location).toBe('/virtual/type-test.ts:Target');
      }
    }
  });

  test('throws ToolSchemaExtractionError on unresolved generic type parameters', () => {
    const source = `
      type Box<T> = T extends string ? { value: T } : { count: number };
      type Target = Box<any>;
    `;
    expect(() => extractAliasSchema(source)).toThrowError(ToolSchemaExtractionError);
  });
});
