import { expect, test } from 'vite-plus/test';
import ts from 'typescript';
import { formatSource } from './format-source.ts';

const tokens = (source: string): string[] => {
  const scanner = ts.createScanner(
    ts.ScriptTarget.ES2023,
    true,
    ts.LanguageVariant.Standard,
    source,
  );
  const result: string[] = [];
  for (let token = scanner.scan(); token !== ts.SyntaxKind.EndOfFileToken; token = scanner.scan()) {
    if (token !== ts.SyntaxKind.SemicolonToken) {
      result.push(scanner.getTokenText());
    }
  }
  return result;
};

test.each([
  'export async function main(){const x={answer:42};return x;}',
  'import {x} from "zf:sdk";\nconst result=await x({a:1,b:2});\nreturn result;',
  'const literal = " do not change this ";\nreturn literal;',
])('formatSource formats original source without changing tokens: %s', (source) => {
  const formatted = formatSource(source);
  expect(tokens(formatted)).toEqual(tokens(source));
  expect(formatSource(formatted)).toBe(formatted);
  expect(formatted).toContain(' = ');
});
