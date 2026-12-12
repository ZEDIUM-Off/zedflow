import type { CodemodeTool } from '@earendil-works/pi-codemode';
import { type DiscoveryCatalog, searchCatalog } from '@earendil-works/pi-codemode/discovery';
import { decodeExpression } from './wire.ts';

export interface SdkBinding {
  readonly declaration: string;
  readonly expression: string;
  readonly calls: readonly CodemodeTool[];
  readonly describe: (query: string | { readonly query: string }) => string;
}

export interface BoundMember {
  readonly path: string;
  readonly signature: string;
  readonly description: string;
  readonly details?: string;
  readonly tool: CodemodeTool;
  readonly expression: string;
}

export const internalName = (path: readonly string[]): string =>
  `__zf_sdk_${Buffer.from(JSON.stringify(path)).toString('hex')}`;

export const methodExpression = (name: string, positional: boolean): string =>
  `async (...args) => {
    if (!${positional} && args.length > 1) throw Error('SDK callbacks and options are unsupported');
    const value = ${positional} ? args : (args[0] ?? {});
    const check = (v) => {
      if (v !== null && typeof v === 'object') {
        if (Object.getPrototypeOf(v) !== Object.prototype && !Array.isArray(v) && Object.getPrototypeOf(v) !== null) throw Error('SDK expects JSON');
        Object.values(v).forEach(check);
      } else if (typeof v !== 'string' && typeof v !== 'boolean' && typeof v !== 'number' && v !== null) throw Error('SDK expects JSON');
    };
    check(value);
    return decode(await tools[${JSON.stringify(name)}](value));
  }`;

export const assembleBinding = (
  declaration: string,
  expressions: readonly string[],
  members: readonly BoundMember[],
  namespaces: readonly string[],
): SdkBinding => ({
  declaration,
  expression: `(() => {const decode = ${decodeExpression};return ({${expressions.join(',')}});})()`,
  calls: members.map((member) => member.tool),
  describe: (query) => describeMembers(members, namespaces, query),
});

const describeMembers = (
  members: readonly BoundMember[],
  namespaces: readonly string[],
  query: string | { readonly query: string },
): string => {
  if (typeof query === 'string') {
    const exact = members.find((member) => member.path === query);
    if (exact) {
      return `${exact.path}${exact.signature}\n${exact.details ?? ''}\n${exact.description}`;
    }
    return (
      members
        .filter((member) => member.path.startsWith(`${query}.`))
        .map((member) => member.path)
        .join('\n') || `Unknown SDK scope: ${query}. Modules: ${namespaces.join(', ')}`
    );
  }
  const matches = searchCatalog(discoveryCatalog(members, namespaces), query.query, 10);
  return matches
    .map((match) => `${match.name}: ${match.description?.split('\n')[0] ?? ''}`)
    .join('\n');
};

const discoveryCatalog = (
  members: readonly BoundMember[],
  namespaces: readonly string[],
): DiscoveryCatalog => ({
  namespaces: namespaces.map((name) => ({ name })),
  tools: members.map((member) => ({
    name: member.path,
    namespace: member.path.split('.')[0] ?? '',
    description: member.description,
    inputSchema: member.tool.inputSchema ?? {},
  })),
});
