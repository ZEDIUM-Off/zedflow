import { z } from 'zod';
import type { RequestToolSpec } from '../request/pi-primitives.ts';
import { readSkill, type Skill } from '../skills/index.ts';
import { address, isScript, readable, sourcePath, writable } from './paths.ts';

const coordinate = z.number().int().positive();
const schema = z.strictObject({
  action: z
    .enum([
      'run',
      'save',
      'check',
      'lint',
      'format',
      'inspect',
      'read',
      'list',
      'history',
      'restore',
      'test',
      'api',
    ])
    .optional(),
  name: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,47}$/)
    .optional(),
  source: z.string().optional(),
  files: z.record(writable, z.string()).optional(),
  entry: address.optional(),
  resources: z
    .array(
      z.strictObject({ skill: z.string(), path: z.string().endsWith('.ts'), file: sourcePath }),
    )
    .min(1)
    .max(16)
    .optional(),
  edits: z
    .array(z.strictObject({ file: address, before: z.string().min(1), after: z.string() }))
    .max(64)
    .optional(),
  remove: z.array(writable).max(64).optional(),
  reset: z.boolean().optional(),
  query: z.string().max(300).optional(),
  file: readable.optional(),
  line: coordinate.optional(),
  column: coordinate.optional(),
  kind: z.enum(['type', 'members']).optional(),
  step: coordinate.optional(),
  before: coordinate.optional(),
  limit: coordinate.max(50).optional(),
});
export type CodeCommand = z.infer<typeof schema>;
export type Action = NonNullable<CodeCommand['action']>;
export const codemodeSpec: RequestToolSpec = {
  name: 'codemode',
  description: `One run-local workspace. {name:'discover',source:"return await api('tools')"} creates scripts/NNN-discover.ts (async body, static imports); name optional. Or files:{'main.ts':'export async function main(){...}'}. main.ts aliases the active script. Import ../lib/, ../types/, ../machines/ from scripts. Copy skill sources with resources:[{skill,path,file}]. New scripts and entry edits run by default; shared changes alone only save. Use check for a dry run. Strictly check all active code before effects. Fix using edits:[{file,before,after}] (unique match); remove:[file] for shared files. Actions: save, check, lint, format, inspect (file,line,column 1-based, kind type/members), run, test (tests/*.test.ts export test(), throw on failure; no live services), list, read (file, optional line,column), api (query), history (optional file,before,limit), restore (step or historical script file; code only, never runs). Read historical files by step. Read .zf/manifest.toon after context loss; .zf/ is read-only. reset:true clears the workspace. Globals: tools, api, fmt, parse, text, store, load. Use store/load with text paths data/ or artifacts/. Imports: zf:sdk, zf:kit, zf:machines, xstate, zod. Each execution is fresh; verify uncertain effects before retrying.`,
  parameters: z.toJSONSchema(schema, { io: 'input', target: 'draft-7' }),
};
const views = new Set<Action>(['list', 'history', 'read', 'api', 'restore']);
const validate = (c: CodeCommand): void => {
  if (c.source !== undefined && c.files !== undefined) {
    throw new Error('Choose source or files');
  }
  if (c.step !== undefined && c.action !== 'restore' && c.action !== 'read') {
    throw new Error('step requires read or restore');
  }
  validateTarget(c);
  validatePosition(c);
  if (c.action && views.has(c.action)) {
    validateView(c);
  }
};
const validatePosition = (c: CodeCommand): void => {
  if ((c.line || c.column) && c.action !== 'read' && c.action !== 'inspect') {
    throw new Error('Coordinates require read or inspect');
  }
  if (c.kind && c.action !== 'inspect') {
    throw new Error('kind requires inspect');
  }
};
const validateTarget = (c: CodeCommand): void => {
  if (
    c.file !== undefined &&
    !['test', 'restore', 'history', 'read', 'inspect', 'format'].includes(c.action ?? '')
  ) {
    throw new Error(
      'Use entry to select the active script. Restore older scripts before running them.',
    );
  }
  if (c.step && c.file?.startsWith('.zf/')) {
    throw new Error('Read metadata by path without step');
  }
  validateOptions(c);
};
const validateOptions = (c: CodeCommand): void => {
  if ((c.limit || c.before) && c.action !== 'history') {
    throw new Error('before and limit require history');
  }
  if (c.query !== undefined && c.action !== 'api') {
    throw new Error('query requires api');
  }
};
const validateView = (c: CodeCommand): void => {
  const writes = [c.source, c.name, c.files, c.edits, c.remove, c.resources, c.entry];
  if (writes.some((v) => v !== undefined) || c.reset) {
    throw new Error('Use a separate command for workspace changes');
  }
  if (c.action === 'restore' && Number(!!c.file) + Number(!!c.step) !== 1) {
    throw new Error('Restore one script file or step');
  }
};
export const parseCommand = (input: unknown, skills: readonly Skill[] = []): CodeCommand => {
  const command = schema.parse(input);
  validate(command);
  if (!command.resources?.length) {
    return command;
  }
  const files = { ...command.files };
  for (const resource of command.resources) {
    if (files[resource.file] !== undefined || resource.file === 'main.ts') {
      throw new Error('Conflicting workspace sources');
    }
    files[resource.file] = readSkill(skills, resource.skill, resource.path);
  }
  return { ...command, files };
};
export const actionFor = (c: CodeCommand): Action => {
  if (c.action) {
    return c.action;
  }
  if (c.source !== undefined || c.files?.['main.ts'] !== undefined) {
    return 'run';
  }
  return editsAction(c);
};
const editsAction = (c: CodeCommand): Action => {
  if (c.edits?.some(({ file }) => file === 'main.ts' || isScript(file))) {
    return 'run';
  }
  return c.files || c.remove || c.reset || c.edits ? 'save' : 'run';
};
