import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, test } from 'vite-plus/test';
import { resolveCompilerOptions } from './schema-compiler-options.ts';

test('resolves paths aliases while enforcing strict extraction defaults', () => {
  const artifacts = join(process.cwd(), '.artifacts');
  mkdirSync(artifacts, { recursive: true });
  const dir = mkdtempSync(join(artifacts, 'schema-options-'));
  try {
    writeFileSync(
      join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: { '@zf/types': ['./types.ts'] },
          strict: false,
        },
      }),
    );
    const options = resolveCompilerOptions(join(dir, 'tool.ts'));
    expect(options.paths).toEqual({ '@zf/types': ['./types.ts'] });
    expect(options.strict).toBe(true);
    expect(options.moduleResolution).toBe(ts.ModuleResolutionKind.NodeNext);
    writeFileSync(join(dir, 'tsconfig.json'), '{invalid');
    expect(resolveCompilerOptions(join(dir, 'tool.ts')).strict).toBe(true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
