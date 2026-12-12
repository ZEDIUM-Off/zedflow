import {
  bindSdkModules,
  type CodemodeTool,
  type CompileCodeInput,
  renderDeclarations,
  toCodemodeIdentifier,
  toCodemodeTool,
} from '@zf/tools';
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
    const selected = tools.filter(
      (t) => query === 'tools' || t.name === query || `tools.${t.name}` === query,
    );
    if (selected.length) {
      return renderDeclarations({ tools: selected });
    }
    if (query === 'globals') {
      return runtimeDeclarations;
    }
    if (query === 'zf:sdk') {
      return Object.keys(ctx.options.modules ?? {}).join(', ');
    }
    if (Object.hasOwn(modules, query)) {
      return modules[query]?.declaration ?? '';
    }
    if (query) {
      return query.includes(' ') ? sdk.describe({ query }) : sdk.describe(query);
    }
    return `tools: ${tools.map((t) => t.name).join(', ')}\nModules: ${Object.keys(modules).join(', ')}\nSDK: ${Object.keys(ctx.options.modules ?? {}).join(', ')}. Query a module, tool, SDK member path, or search phrase.`;
  };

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
  const helpers: CodemodeTool[] = [
    ...skillBindings(ctx),
    {
      name: 'api',
      signature: '(query?:string):Promise<string>',
      execute: (q) => describe(typeof q === 'string' ? q : '').slice(0, 32000),
    },
  ];
  const globals = [...host.globals, ...helpers];
  const effects = new Map([...globals, ...sdk.calls].map((t) => [t.name, t]));
  const policies = new Map(ctx.options.tools?.map((t) => [t.name, t.replay]));
  checkNames([...tools, ...globals, ...sdk.calls]);
  return {
    tools: [...tools, ...sdk.calls],
    globals,
    describe,
    effects,
    declarations: {
      modules,
      globals:
        runtimeDeclarations +
        (tools.length ? '' : 'declare var tools:{};\n') +
        renderDeclarations({ tools, globals: helpers }).replace(
          'declare const tools:',
          'declare var tools:',
        ),
    },
    policy: (name) =>
      policies.get(name) ??
      (globals.some((g) => g.name === name) && !name.startsWith('__machine_') ? 'safe' : 'unsafe'),
  };
};
