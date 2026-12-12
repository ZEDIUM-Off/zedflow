import { z } from 'zod';
import { readSkill, type Skill } from '../skills/index.ts';
import type { RequestToolSpec } from '../request/pi-primitives.ts';
import type { CodeWorkspace } from './archive.ts';

const file = z
  .string()
  .max(180)
  .regex(/^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.ts$/)
  .refine(
    (name) => !name.endsWith('.d.ts') && !name.includes('node_modules/'),
    'Use relative .ts files only',
  );
const coordinate = z.number().int().positive();
const edit = z.strictObject({ file, before: z.string().min(1), after: z.string() });
const commandSchema = z.strictObject({
  action: z.enum(['run', 'check', 'inspect', 'read', 'list', 'api', 'format', 'lint']).optional(),
  source: z.string().optional(),
  files: z.record(file, z.string()).optional(),
  entry: file.optional(),
  resources: z
    .array(z.strictObject({ skill: z.string(), path: z.string().endsWith('.ts'), file }))
    .max(16)
    .optional(),
  edits: z.array(edit).max(64).optional(),
  remove: z.array(file).max(64).optional(),
  reset: z.boolean().optional(),
  query: z.string().max(300).optional(),
  file: file.optional(),
  line: coordinate.optional(),
  column: coordinate.optional(),
  kind: z.enum(['type', 'members']).optional(),
});
export type CodeCommand = z.infer<typeof commandSchema>;

export const codemodeSpec: RequestToolSpec = {
  name: 'codemode',
  description: `Run strict TypeScript in a fresh QuickJS VM. Use {source:"return await api('tools')"} (async body with static imports) or {files:{'main.ts':'export async function main(){...}'}, entry:'main.ts'}. Copy configured skill sources with resources:[{skill,path,file}]. All .ts files must pass before any effect. Files survive errors in this run. Use edits [{file,before,after}] with unique matches, remove [file], reset:true for a fresh workspace. Default action run; check/lint/format never run code; lint adds unused and control-flow checks; inspect uses file,line,column (1-based), kind type/members. Use list, read (optional starting line and column) or api with query even while code is invalid. Globals: tools, api, fmt, parse, text, store, load. Import configured modules from zf:sdk, zf:kit, zf:machines, xstate or zod. Return only useful data. A retry is a new execution: check uncertain effects first.`,
  parameters: z.toJSONSchema(commandSchema, { io: 'input', target: 'draft-7' }),
};

export const parseCommand = (input: unknown, skills: readonly Skill[] = []): CodeCommand => {
  const command = commandSchema.parse(input);
  if (command.source !== undefined && command.files !== undefined) {
    throw new Error('Choose source or files');
  }
  if (command.resources === undefined) {
    return command;
  }
  const files = { ...command.files };
  for (const resource of command.resources) {
    if (files[resource.file] !== undefined || command.source !== undefined) {
      throw new Error('Conflicting workspace sources');
    }
    files[resource.file] = readSkill(skills, resource.skill, resource.path);
  }
  return { ...command, files };
};

const applyEdit = (files: Record<string, string>, change: z.infer<typeof edit>): void => {
  const source = files[change.file];
  if (
    source === undefined ||
    !source.includes(change.before) ||
    source.indexOf(change.before) !== source.lastIndexOf(change.before)
  ) {
    throw new Error(`Expected exactly one match in ${change.file}; read the file first`);
  }
  files[change.file] = source.replace(change.before, () => change.after);
};

const updateFiles = (
  previous: CodeWorkspace | undefined,
  command: CodeCommand,
  entry: string,
): Record<string, string> => {
  const files = { ...previous?.files, ...command.files };
  if (command.source !== undefined) {
    files[entry] = command.source;
  }
  for (const name of command.remove ?? []) {
    delete files[name];
  }
  for (const change of command.edits ?? []) {
    applyEdit(files, change);
  }
  checkSize(files);
  return files;
};
const checkSize = (files: Record<string, string>): void => {
  if (Object.keys(files).length > 64 || Buffer.byteLength(JSON.stringify(files)) > 512 * 1024) {
    throw new Error('Workspace exceeds 64 files or 512 KiB');
  }
};
const isSnippet = (
  entry: string,
  previous: CodeWorkspace | undefined,
  command: CodeCommand,
): boolean =>
  command.source !== undefined ||
  (entry === previous?.entry && previous.snippet && command.files?.[entry] === undefined);

export const updateWorkspace = (
  current: CodeWorkspace | undefined,
  command: CodeCommand,
): CodeWorkspace => {
  const previous = command.reset ? undefined : current;
  const entry = command.entry ?? previous?.entry ?? 'main.ts';
  const files = updateFiles(previous, command, entry);
  const snippet = isSnippet(entry, previous, command);
  return { entry, files, snippet, store: previous?.store ?? {} };
};
