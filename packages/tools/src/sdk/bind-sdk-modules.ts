import ts from 'typescript';
import { assembleBinding, type SdkBinding } from './binding.ts';
import { readOctokitMethods, sdkTypePrelude } from './declarations.ts';
import { bindOctokit, isOctokit } from './octokit.ts';
import { bindPlain } from './plain.ts';
import { assertPlainObject } from './wire.ts';

/** Host instances stay in Node. Every returned call is unsafe unless the host explicitly grants replay. */
const createBinding = (modules: Readonly<Record<string, object>>): SdkBinding => {
  assertPlainObject(modules);
  const entries = Object.entries(modules);
  entries.forEach(([name, value]) => validateModule(name, value));
  const methods = entries.some(([, value]) => isOctokit(value)) ? readOctokitMethods() : [];
  const surfaces = entries.map(([name, value]) =>
    isOctokit(value) ? bindOctokit(name, value, methods) : bindPlain(name, value),
  );
  const prelude = `${methods.length ? sdkTypePrelude : ''}type SdkJson = null | boolean | number | string | SdkJson[] | { [key: string]: SdkJson };\n`;
  return assembleBinding(
    prelude + surfaces.map((surface) => surface.declaration).join('\n'),
    surfaces.map((surface) => surface.expression),
    surfaces.flatMap((surface) => surface.members),
    entries.map(([name]) => name),
  );
};

const validateModule = (name: string, value: object): void => {
  if (
    !/^[A-Za-z_$][\w$]*$/.test(name) ||
    ts.createScanner(ts.ScriptTarget.ESNext, false, ts.LanguageVariant.Standard, name).scan() !==
      ts.SyntaxKind.Identifier ||
    ['default', 'constructor', 'prototype', '__proto__'].includes(name)
  ) {
    throw new Error(`Invalid SDK module name: ${name}`);
  }
  if (typeof value !== 'object' || value === null) {
    throw new Error(`SDK module ${name} must be an object`);
  }
};

// Instances and their captured credentials have the same lifetime as the host configuration.
const bindings = new WeakMap<object, SdkBinding>();
export const bindSdkModules = (modules: Readonly<Record<string, object>>): SdkBinding => {
  const cached = bindings.get(modules);
  if (cached) {
    return cached;
  }
  const binding = createBinding(modules);
  bindings.set(modules, binding);
  return binding;
};
