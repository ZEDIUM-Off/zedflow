import { join } from 'node:path';
import { getDocsPath, getSkillsPath, readDoc } from '@zf/kit';
import { expect, test } from 'vite-plus/test';
import { Command } from '../command.ts';

test('reads bundled Markdown without loading project configuration', async () => {
  const output: string[] = [];
  const errors: string[] = [];
  const cli = new Command({
    cwd: join(getDocsPath(), 'absent-project'),
    stdout: { write: (text) => output.push(text) },
    stderr: { write: (text) => errors.push(text) },
  });
  expect(await cli.run(['docs'])).toBe(0);
  expect(output.pop()).toBe(readDoc());
  expect(await cli.run(['docs', 'path', '--json'])).toBe(0);
  expect(JSON.parse(output.pop() ?? '')).toEqual({ docs: getDocsPath(), skills: getSkillsPath() });
  const page = 'domains/product/terms/run/TERM.md';
  expect(await cli.run(['docs', page, '--json'])).toBe(0);
  expect(JSON.parse(output.pop() ?? '')).toEqual({ page, markdown: readDoc(page) });
  expect(await cli.run(['docs', '../package.json'])).toBe(1);
  expect(errors.pop()).toContain('Expected index.md');
  expect(await cli.run(['docs', 'bad', 'arguments'])).toBe(1);
  expect(errors.pop()).toContain('Usage:');
});
