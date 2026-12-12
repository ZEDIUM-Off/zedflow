import { getDocsPath, getSkillsPath, readDoc } from '@zf/kit';
import type { ParsedCliArgs } from '../args/parser.ts';
import type { CliContext } from './context.ts';

export class DocsCommand {
  public async execute({ presenter }: CliContext, { subargs }: ParsedCliArgs): Promise<number> {
    if (subargs.length > 1) {
      throw new Error('Usage: zf docs [path|<page.md>] [--json]');
    }
    const [page = 'index.md'] = subargs;
    if (page === 'path') {
      const docs = getDocsPath();
      presenter.data({ docs, skills: getSkillsPath() }, docs);
    } else {
      const markdown = readDoc(page);
      presenter.data({ page, markdown }, markdown);
    }
    return 0;
  }
}
