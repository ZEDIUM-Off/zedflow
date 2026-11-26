import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { type MachineTemplateKind, renderMachineTemplate } from '@zf/kit';

export interface ScaffoldMachineOptions {
  readonly id: string;
  readonly targetDir: string;
  readonly template?: MachineTemplateKind;
  readonly description?: string;
  readonly version?: string;
  readonly packageName?: string;
}

export interface ScaffoldResult {
  readonly id: string;
  readonly template: MachineTemplateKind;
  readonly dir: string;
  readonly files: readonly string[];
}

const VALID_TEMPLATES: readonly MachineTemplateKind[] = [
  'basic-workflow',
  'agent-machine',
  'classifier-router',
];

const isNotFound = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT';

const assertDirectoryEmptyOrMissing = async (dir: string): Promise<void> => {
  try {
    const entries = await readdir(dir);
    if (entries.length > 0) {
      throw new Error(`Target machine directory "${dir}" already exists and is not empty`);
    }
  } catch (error: unknown) {
    if (isNotFound(error)) {
      return;
    }
    throw error;
  }
};

export const parseTemplateKind = (raw: string | undefined): MachineTemplateKind => {
  const value = raw ?? 'basic-workflow';
  const match = VALID_TEMPLATES.find((entry) => entry === value);
  if (match === undefined) {
    throw new Error(`Invalid template "${value}": expected one of ${VALID_TEMPLATES.join(', ')}`);
  }
  return match;
};

export class MachineScaffolder {
  public async scaffold(options: ScaffoldMachineOptions): Promise<ScaffoldResult> {
    const template = options.template ?? 'basic-workflow';
    const rendered = renderMachineTemplate(template, {
      id: options.id,
      ...(options.description !== undefined ? { description: options.description } : {}),
      ...(options.version !== undefined ? { version: options.version } : {}),
      ...(options.packageName !== undefined ? { packageName: options.packageName } : {}),
    });
    const dir = resolve(options.targetDir, rendered.id);
    await assertDirectoryEmptyOrMissing(dir);
    const created: string[] = [];
    for (const [relativePath, content] of Object.entries(rendered.files)) {
      const fullPath = join(dir, relativePath);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, content, 'utf8');
      created.push(relativePath);
    }
    return { id: rendered.id, template, dir, files: created.sort() };
  }
}
