import { z } from 'zod';
import {
  bindSdkModules,
  type CodemodeTool,
  type CompileCodeInput,
  renderDeclarations,
  toCodemodeIdentifier,
  toCodemodeTool,
} from '@zf/tools';
import { readDoc, usesHandbook } from '../handbook.ts';
import { capabilities, skillBindings } from './capabilities.ts';
import { runtimeDeclarations, runtimeModules } from './runtime.ts';
import type { CodeContext } from './types.ts';

export interface Environment {
  readonly globals: readonly CodemodeTool[];
  readonly tools: readonly CodemodeTool[];
  readonly declarations: Pick<CompileCodeInput, 'globals' | 'modules'>;
  readonly describe: (query: string) => string;
  readonly effects: ReadonlyMap<string, CodemodeTool>;
  readonly policy: (name: string) => 'safe' | 'unsafe';
}

const selectTools = ({ options, input }: CodeContext): CodemodeTool[] => {
  const selected = new Map((options.tools ?? []).map((t) => [t.name, toCodemodeTool(t)]));
  for (const spec of input.specs ?? []) {
    if (!selected.has(spec.name)) {
      selected.set(spec.name, {
        name: spec.name,
        description: spec.description,
        inputSchema: spec.parameters,
        outputSchema: { type: 'string' },
        execute: () => {
          throw new Error('Unbound tool');
        },
      });
    }
  }
  if ([...selected.keys()].some((name) => name.startsWith('__'))) {
    throw new Error('Reserved internal tool prefix');
  }
  return [...selected.values()].filter((t) => !input.allowlist || input.allowlist.includes(t.name));
};

const checkNames = (all: readonly CodemodeTool[]): void => {
  const names = new Set<string>();
  for (const tool of all) {
    const name = toCodemodeIdentifier(tool.name);
    if (
      names.has(name) ||
      ['codeCall', 'codemode', '__proto__', 'constructor', 'prototype'].includes(name)
    ) {
      throw new Error(`Conflicting capability: ${name}`);
    }
    names.add(name);
  }
};

const catalog =
  (
    tools: CodemodeTool[],
    modules: CompileCodeInput['modules'],
    ctx: CodeContext,
    sdk: ReturnType<typeof bindSdkModules>,
  ) =>
  (query: string): string => {
    const names = Object.keys(ctx.options.modules ?? {}).join(', ');
    if (!query) {
      return `tools: ${tools.map((t) => t.name).join(', ')}\nModules: ${Object.keys(modules).join(', ')}\nSDK: ${names}. Query a module, tool, SDK member path, or search phrase.`;
    }
    if (query === 'tools' && !tools.length) {
      return 'No tools configured.';
    }
    if (query === 'zf:sdk') {
      return names;
    }
    return describeMember(query, tools, modules, sdk);
  };
const describeMember = (
  query: string,
  tools: CodemodeTool[],
  modules: CompileCodeInput['modules'],
  sdk: ReturnType<typeof bindSdkModules>,
): string => {
  const selected = tools.filter(
    (t) => query === 'tools' || t.name === query || `tools.${t.name}` === query,
  );
  if (selected.length) {
    return renderDeclarations({ tools: selected });
  }
  if (query === 'globals') {
    return runtimeDeclarations;
  }
  if (Object.hasOwn(modules, query)) {
    return modules[query]?.declaration ?? '';
  }
  return query.includes(' ') ? sdk.describe({ query }) : sdk.describe(query);
};

const helpersFor = (ctx: CodeContext, describe: Environment['describe']): CodemodeTool[] => [
  ...skillBindings(ctx),
  ...(usesHandbook(ctx.options.skills ?? [])
    ? [
        {
          name: 'docs.read',
          spread: true,
          signature: '(page:string,from?:string):Promise<string>',
          execute: (args: unknown) => {
            const [page, from] = z
              .tuple([z.string()], z.string())
              .refine((parts) => parts.length <= 2)
              .parse(args);
            return readDoc(page, from);
          },
        },
      ]
    : []),
  {
    name: 'api',
    signature: '(query?:string):Promise<string>',
    execute: (q) => describe(typeof q === 'string' ? q : '').slice(0, 32000),
  },
];
const declarations = (tools: CodemodeTool[], helpers: CodemodeTool[]): string =>
  runtimeDeclarations +
  (tools.length ? '' : 'declare var tools:{};\n') +
  renderDeclarations({ tools, globals: helpers }).replace(
    'declare const tools:',
    'declare var tools:',
  );
export const environment = (ctx: CodeContext): Environment => {
  const sdk = bindSdkModules(ctx.options.modules ?? {});
  const tools = selectTools(ctx);
  const host = capabilities(ctx);
  const modules = {
    ...runtimeModules,
    ...host.modules,
    'zf:sdk': { declaration: sdk.declaration, expression: sdk.expression },
    'zf:tools': {
      declaration: 'export const tools: typeof globalThis.tools;',
      expression: '({tools})',
    },
  };
  const describe = catalog(tools, modules, ctx, sdk);
  const helpers = helpersFor(ctx, describe);
  const globals = [...host.globals, ...helpers];

  const policies = new Map(ctx.options.tools?.map((t) => [t.name, t.replay]));
  checkNames([...tools, ...globals, ...sdk.calls]);
  return {
    tools: [...tools, ...sdk.calls],
    globals,
    describe,
    effects: new Map([...globals, ...sdk.calls].map((t) => [t.name, t])),
    declarations: { modules, globals: declarations(tools, helpers) },
    policy: (name) =>
      policies.get(name) ??
      (globals.some((g) => g.name === name) && !name.startsWith('__machine_') ? 'safe' : 'unsafe'),
  };
};
