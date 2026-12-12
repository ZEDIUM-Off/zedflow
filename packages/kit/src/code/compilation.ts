import { compileCode, type CompileCodeInput } from '@zf/tools';
import { actionFor, type CodeCommand } from './command.ts';
import type { Environment } from './environment.ts';
import { isAsset, isScript, isTest } from './paths.ts';
import { selectedTests, suiteSource } from './suite.ts';
import type { Project } from './workspace.ts';

const sources = (project: Project, testing: boolean): Record<string, string> =>
  Object.fromEntries(
    Object.entries(project.files).filter(
      ([file]) => !isAsset(file) && !(testing ? isScript(file) : isTest(file)),
    ),
  );
const buildInput = (
  project: Project,
  testing: boolean,
  tests?: string[],
): Pick<CompileCodeInput, 'files' | 'entry' | 'snippet' | 'entryRoots'> => {
  const files = sources(project, testing);
  if (tests) {
    return { files: { ...files, 'suite.ts': suiteSource(tests) }, entry: 'suite.ts' };
  }
  if (testing || !project.state.version) {
    return { files: { ...files, 'check.ts': 'export async function main(){}' }, entry: 'check.ts' };
  }
  const entryRoots = project.state.legacyRoot
    ? [project.state.legacyRoot]
    : ['scripts/', '', 'lib/'];
  return { files, entry: project.entry, snippet: project.snippet, entryRoots };
};
export const compileProject = (
  project: Project,
  env: Environment,
  command: CodeCommand,
): { program: ReturnType<typeof compileCode>; tests?: string[] } => {
  const action = actionFor(command);
  if (action === 'run' && !project.state.version) {
    throw new Error('No active script. Provide source or main.ts.');
  }
  const tests = action === 'test' ? selectedTests(project, command.file) : undefined;
  const testing = !!tests || (action === 'inspect' && isTest(command.file ?? ''));
  const input = buildInput(project, testing, tests);
  const program = compileCode({ ...input, ...env.declarations, lint: action === 'lint' });
  return { program, ...(tests ? { tests } : {}) };
};
