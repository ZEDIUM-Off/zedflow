import { operationFor } from './operation.ts';
import { type BoundMember, internalName, methodExpression } from './binding.ts';
import type { ModuleSurface } from './octokit.ts';
import { assertJsonInput, assertPlainObject, encodeWire } from './wire.ts';

const unavailable = new Set([
  'auth',
  'request',
  'headers',
  'transport',
  'client',
  'url',
  'defaults',
]);

const singleArgument = (args: readonly unknown[]): unknown => {
  if (args.length !== 1) {
    throw new Error('Expected one argument');
  }
  return args[0];
};

const functionMember = (path: readonly string[], fn: Function, receiver: object): BoundMember => {
  const name = internalName(path);
  const operation = operationFor(fn);
  return {
    path: path.join('.'),
    signature: operation?.signature ?? '(...args: SdkJson[]) => Promise<unknown>',
    description:
      operation?.description ??
      'Explicit host function. Runtime TypeScript parameter and result types are erased; JSON arguments only.',
    expression: methodExpression(name, true),
    tool: {
      name,
      execute: async (args, context) => {
        context.signal.throwIfAborted();
        assertJsonInput(args);
        if (!Array.isArray(args)) {
          throw new Error('SDK positional arguments must be an array');
        }
        try {
          if (operation) {
            return encodeWire(await operation.execute(singleArgument(args), context.signal));
          }
          return encodeWire(await Reflect.apply(fn, receiver, args));
        } catch {
          throw new Error(`SDK call failed: ${path.join('.')}`);
        }
      },
    },
  };
};

const walkPlain = (
  value: object,
  path: readonly string[],
  members: BoundMember[],
  ancestors: ReadonlySet<object>,
): { readonly declaration: string; readonly expression: string } => {
  assertPlainObject(value);
  if (ancestors.has(value)) {
    throw new Error('Cyclic SDK modules are unsupported');
  }
  const next = new Set([...ancestors, value]);
  const fields = Object.entries(value).map(([key, child]: [string, unknown]) => {
    validateMember(key, path, child);
    if (typeof child === 'function') {
      const member = functionMember([...path, key], child, value);
      members.push(member);
      return namedField(key, member.signature, member.expression);
    }
    const nested = walkPlain(child as object, [...path, key], members, next);
    return namedField(key, nested.declaration, nested.expression);
  });
  return {
    declaration: `{${fields.map((field) => field.declaration).join(';')}}`,
    expression: `{${fields.map((field) => field.expression).join(',')}}`,
  };
};

export const bindPlain = (name: string, value: object): ModuleSurface => {
  const members: BoundMember[] = [];
  const surface = walkPlain(value, [name], members, new Set());
  return {
    members,
    declaration: `export const ${name}: ${surface.declaration};`,
    expression: `${JSON.stringify(name)}: ${surface.expression}`,
  };
};

const validateMember = (key: string, path: readonly string[], child: unknown): void => {
  if (!/^[A-Za-z_$][\w$]*$/.test(key) || unavailable.has(key)) {
    throw new Error(`Unavailable SDK member: ${[...path, key].join('.')}`);
  }
  if (
    typeof child !== 'function' &&
    (typeof child !== 'object' || child === null || Array.isArray(child))
  ) {
    throw new Error('SDK modules must contain only explicit objects and functions');
  }
};

const namedField = (
  key: string,
  declaration: string,
  expression: string,
): { readonly declaration: string; readonly expression: string } => ({
  declaration: `${key}: ${declaration}`,
  expression: `${key}: ${expression}`,
});
