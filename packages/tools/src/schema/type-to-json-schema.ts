import ts from 'typescript';

export type JsonSchemaObject = Readonly<Record<string, unknown>>;

interface ConvertContext {
  readonly checker: ts.TypeChecker;
  readonly seen: Set<ts.Type>;
  readonly depth: number;
  readonly fail: (type: ts.Type, reason: string) => ToolSchemaExtractionError;
}

const MAX_DEPTH = 32;

const PRIMITIVE_FLAGS: readonly (readonly [ts.TypeFlags, JsonSchemaObject])[] = [
  [ts.TypeFlags.String, { type: 'string' }],
  [ts.TypeFlags.Number, { type: 'number' }],
  [ts.TypeFlags.Boolean, { type: 'boolean' }],
  [ts.TypeFlags.Null, { type: 'null' }],
  [ts.TypeFlags.Unknown, {}],
  [ts.TypeFlags.VoidLike, {}],
];

const NON_JSON_BUILTINS = new Set(
  'Date,RegExp,Map,Set,WeakMap,WeakSet,Promise,Error,Function,Uint8Array,ArrayBuffer'.split(','),
);

const OBJECT_REJECTIONS: readonly (readonly [string, (type: ts.Type) => boolean])[] = [
  [
    'Type is not a supported JSON-representable TypeScript type',
    (t) =>
      (t.flags & ts.TypeFlags.Object) === 0 &&
      (!t.isIntersection() || !t.types.every((m) => (m.flags & ts.TypeFlags.Object) !== 0)),
  ],
  [
    'Built-in non-JSON object type is not supported',
    (t) => NON_JSON_BUILTINS.has(String(t.getSymbol()?.getName())),
  ],
  [
    'Callable or constructable types are not JSON-representable',
    (t) => t.getCallSignatures().length + t.getConstructSignatures().length > 0,
  ],
];

export class ToolSchemaExtractionError extends Error {
  public readonly typeName: string;
  public readonly location?: string;

  public constructor(typeName: string, reason: string, location?: string) {
    const where = location !== undefined ? ` at ${location}` : '';
    const guidance =
      'Pass an explicit Zod `input` or `output` schema to defineTool() for unsupported types.';
    super(`Cannot extract JSON Schema for type "${typeName}"${where}: ${reason}. ${guidance}`);
    this.name = 'ToolSchemaExtractionError';
    this.typeName = typeName;
    if (location !== undefined) {
      this.location = location;
    }
  }
}

export const extractSymbolDescription = (
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
): string | undefined => {
  const tag = symbol.getJsDocTags(checker).find((item) => item.name === 'description');
  const text = ts.displayPartsToString(tag?.text ?? symbol.getDocumentationComment(checker)).trim();
  return text.length > 0 ? text : undefined;
};

const convertPrimitive = (checker: ts.TypeChecker, type: ts.Type): JsonSchemaObject | undefined => {
  if (type.isStringLiteral()) {
    return { type: 'string', const: type.value };
  }
  if (type.isNumberLiteral()) {
    return { type: 'number', const: type.value };
  }
  if ((type.flags & ts.TypeFlags.BooleanLiteral) !== 0) {
    return { type: 'boolean', const: checker.typeToString(type) === 'true' };
  }
  for (const [flag, schema] of PRIMITIVE_FLAGS) {
    if ((type.flags & flag) !== 0) {
      return { ...schema };
    }
  }
  return undefined;
};

const convertUnion = (
  ctx: ConvertContext,
  type: ts.UnionType,
  omitUndefined: boolean,
): JsonSchemaObject => {
  const raw = type.types.filter((m) => !omitUndefined || (m.flags & ts.TypeFlags.Undefined) === 0);
  const collapsed = raw.filter((m) => (m.flags & ts.TypeFlags.BooleanLiteral) !== 0).length === 2;
  const members = raw.filter((m) => !collapsed || (m.flags & ts.TypeFlags.BooleanLiteral) === 0);
  const schemas = members.map((member) => convertType(ctx, member, false));
  if (collapsed) {
    schemas.push({ type: 'boolean' });
  }
  if (schemas.length === 1) {
    return schemas[0] ?? {};
  }
  if (!schemas.every((schema) => 'const' in schema)) {
    return { anyOf: schemas };
  }
  const types = new Set(schemas.map((schema) => schema['type']));
  return {
    ...(types.size === 1 ? { type: [...types][0] } : {}),
    enum: schemas.map((schema) => schema['const']),
  };
};

const convertSequence = (ctx: ConvertContext, type: ts.Type): JsonSchemaObject | undefined => {
  if (ctx.checker.isArrayType(type)) {
    const [el] = ctx.checker.getTypeArguments(type as ts.TypeReference);
    if (el === undefined) {
      throw ctx.fail(type, 'Unresolved array element');
    }
    return { type: 'array', items: convertType(ctx, el, false) };
  }
  if (!ctx.checker.isTupleType(type)) {
    return undefined;
  }
  const target = (type as ts.TypeReference).target as ts.TupleType;
  if (target.hasRestElement) {
    throw ctx.fail(type, 'Rest tuples are not supported');
  }
  const prefixItems = ctx.checker
    .getTypeArguments(type as ts.TypeReference)
    .map((arg, i) =>
      convertType(ctx, arg, ((target.elementFlags[i] ?? 0) & ts.ElementFlags.Optional) !== 0),
    );
  return {
    type: 'array',
    prefixItems,
    minItems: target.minLength,
    maxItems: prefixItems.length,
    items: false,
  };
};

const convertProperty = (
  ctx: ConvertContext,
  prop: ts.Symbol,
): { readonly name: string; readonly schema: JsonSchemaObject; readonly required: boolean } => {
  const isOptional = (prop.flags & ts.SymbolFlags.Optional) !== 0;
  const propType =
    prop.valueDeclaration !== undefined
      ? ctx.checker.getTypeOfSymbolAtLocation(prop, prop.valueDeclaration)
      : ctx.checker.getTypeOfSymbol(prop);
  const base = convertType(ctx, propType, isOptional);
  const description = extractSymbolDescription(ctx.checker, prop);
  const schema =
    description !== undefined && base['description'] === undefined
      ? { ...base, description }
      : base;
  return { name: prop.getName(), schema, required: !isOptional };
};

const convertObject = (ctx: ConvertContext, type: ts.Type): JsonSchemaObject => {
  const rejection = OBJECT_REJECTIONS.find(([, matches]) => matches(type));
  if (rejection !== undefined) {
    throw ctx.fail(type, rejection[0]);
  }
  const props = type.getProperties();
  const index = type.getStringIndexType();
  const additional = index !== undefined ? convertType(ctx, index, false) : false;
  if (props.length === 0 && additional !== false) {
    return { type: 'object', additionalProperties: additional };
  }
  const entries = props.map((prop) => convertProperty(ctx, prop));
  const properties = Object.fromEntries(entries.map((entry) => [entry.name, entry.schema]));
  const required = entries.filter((entry) => entry.required).map((entry) => entry.name);
  return {
    type: 'object',
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: additional,
  };
};

const convertType = (
  ctx: ConvertContext,
  type: ts.Type,
  omitUndefined: boolean,
): JsonSchemaObject => {
  const primitive = convertPrimitive(ctx.checker, type);
  if (primitive !== undefined) {
    return primitive;
  }
  if (ctx.depth > MAX_DEPTH || ctx.seen.has(type)) {
    throw ctx.fail(type, 'Recursive or excessively deep type');
  }
  const next: ConvertContext = { ...ctx, depth: ctx.depth + 1 };
  next.seen.add(type);
  try {
    return type.isUnion()
      ? convertUnion(next, type, omitUndefined)
      : (convertSequence(next, type) ?? convertObject(next, type));
  } finally {
    next.seen.delete(type);
  }
};

export const typeToJsonSchema = (
  checker: ts.TypeChecker,
  type: ts.Type,
  location?: string,
): JsonSchemaObject => {
  const fail = (t: ts.Type, reason: string): ToolSchemaExtractionError =>
    new ToolSchemaExtractionError(checker.typeToString(t), reason, location);
  return convertType({ checker, seen: new Set(), depth: 0, fail }, type, false);
};
