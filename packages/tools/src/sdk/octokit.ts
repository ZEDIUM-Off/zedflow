import { validateJsonSchema } from '../custom/json-schema-validate.ts';
import { internalName, methodExpression, type BoundMember } from './binding.ts';
import { methodDeclaration, type SdkMethod } from './declarations.ts';
import { assertJsonInput, encodeWire } from './wire.ts';
import { paginationDeclaration, paginationExpression } from './pagination.ts';

export interface ModuleSurface {
  readonly declaration: string;
  readonly expression: string;
  readonly members: readonly BoundMember[];
}

const record = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Unsupported SDK object');
  }
  return value as Record<string, unknown>;
};

export const isOctokit = (value: object): boolean => {
  const rest: unknown = Object.getOwnPropertyDescriptor(value, 'rest')?.value;
  const paginate: unknown = Object.getOwnPropertyDescriptor(value, 'paginate')?.value;
  const request: unknown = Object.getOwnPropertyDescriptor(value, 'request')?.value;
  return (
    typeof rest === 'object' &&
    rest !== null &&
    typeof paginate === 'function' &&
    typeof request === 'function'
  );
};

const responseValue = (value: unknown): unknown => {
  const response = record(value);
  const headers = record(response['headers']);
  return {
    status: response['status'],
    data: response['data'],
    headers: typeof headers['link'] === 'string' ? { link: headers['link'] } : {},
  };
};

const bindMethod = (moduleName: string, client: object, method: SdkMethod): BoundMember => {
  const path = [moduleName, 'rest', method.group, method.name];
  const name = internalName(path);
  const group = record(record(record(client)['rest'])[method.group]);
  const fn = requireFunction(group[method.name], path.join('.'));
  return {
    path: path.join('.'),
    signature: methodDeclaration(method),
    description: method.description,
    ...(method.details ? { details: method.details } : {}),
    expression: methodExpression(name, false),
    tool: {
      name,
      description: method.description,
      inputSchema: method.inputSchema,
      execute: async (args, context) => {
        context.signal.throwIfAborted();
        assertJsonInput(args);
        validateJsonSchema(method.inputSchema, args);
        try {
          const params = { ...record(args), request: { signal: context.signal } };
          const response: unknown = await Reflect.apply(fn, group, [params]);
          return encodeWire(responseValue(response));
        } catch {
          throw new Error(`SDK call failed: ${path.join('.')}`);
        }
      },
    },
  };
};

export const bindOctokit = (
  moduleName: string,
  client: object,
  methods: readonly SdkMethod[],
): ModuleSurface => {
  const members = methods.map((method) => bindMethod(moduleName, client, method));
  const groups = [...new Set(methods.map((method) => method.group))];
  const declaration = renderGroups(groups, members, false);
  const expression = renderGroups(groups, members, true);
  const paginate = members.some((member) => member.path.endsWith('.rest.issues.listForRepo'));
  return {
    members,
    declaration: `export const ${moduleName}: {rest: {${declaration}};${paginate ? paginationDeclaration.replaceAll('PLACEHOLDER', moduleName) : ''}};`,
    expression: `${JSON.stringify(moduleName)}: (()=>{ const rest = {${expression}}; return {rest${paginate ? `,paginate: (${paginationExpression})(rest.issues.listForRepo)` : ''}};})()`,
  };
};

const renderGroups = (
  groups: readonly string[],
  members: readonly BoundMember[],
  expression: boolean,
): string =>
  groups
    .map(
      (group) =>
        `${JSON.stringify(group)}: {${members
          .filter((member) => member.path.split('.')[2] === group)
          .map(
            (member) =>
              `${JSON.stringify(member.path.split('.')[3])}: ${expression ? member.expression : member.signature}`,
          )
          .join(expression ? ',' : ';')}}`,
    )
    .join(expression ? ',' : ';');

const requireFunction = (value: unknown, path: string): Function => {
  if (typeof value !== 'function') {
    throw new Error(`SDK runtime is missing ${path}`);
  }
  return value;
};
