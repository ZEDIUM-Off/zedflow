import ts from 'typescript';
import type { VirtualProject } from './virtual-project.ts';

const importSpecifiers = (source: ts.SourceFile): readonly string[] => {
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
};

const moduleFactory = (text: string): string => {
  const output = ts.transpileModule(text, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2023,
      module: ts.ModuleKind.CommonJS,
      strict: true,
    },
  });
  return `function(require,module,exports){\n${output.outputText}\n}`;
};

/** Emits only closed virtual factories; this module never evaluates user JavaScript. */
export const bundle = (project: VirtualProject): string => {
  const names = [...project.documents.keys()];
  const factories = [...project.documents.values()].map((document) => moduleFactory(document.text));
  const trustedIds = new Map<string, number>();
  for (const [specifier, module] of Object.entries(project.input.modules)) {
    trustedIds.set(specifier, factories.length);
    factories.push(`function(require,module,exports){module.exports=(${module.expression});}`);
  }
  const edges = [...project.documents.values()].map((document) =>
    Object.fromEntries(
      importSpecifiers(
        ts.createSourceFile(document.name, document.text, ts.ScriptTarget.ES2023, true),
      ).map((specifier) => [
        specifier,
        trustedIds.get(specifier) ??
          names.indexOf(project.resolve(specifier, document.name)?.resolvedFileName ?? ''),
      ]),
    ),
  );
  return emitRuntime(factories, edges, names.indexOf(project.entry));
};

const emitRuntime = (
  factories: readonly string[],
  edges: readonly Readonly<Record<string, number>>[],
  entry: number,
): string => {
  return `return await ((factories,edges) => {
"use strict";
const cache=[];
const __codecallLoad=(id)=>{
  if(cache[id]) return cache[id].exports;
  const module={exports:{}};
  cache[id]=module;
  factories[id]((specifier)=>{
    const next=Object.prototype.hasOwnProperty.call(edges[id]||{},specifier)?edges[id][specifier]:-1;
    if(next<0) throw new Error("Unknown virtual module: "+specifier);
    return __codecallLoad(next);
  },module,module.exports);
  return module.exports;
};
return __codecallLoad(${entry}).main();
})([${factories.join(',\n')}],JSON.parse(${JSON.stringify(JSON.stringify(edges))}));`;
};
