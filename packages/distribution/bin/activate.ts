// Inlined in install.sh. Never run an existing zf to determine who owns it.
import { randomUUID } from 'node:crypto';
import {
  accessSync,
  constants,
  linkSync,
  mkdirSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { archiveHome, legacy, stat } from './legacy.ts';

const validate = (link: string, target: string): void => {
  const file = stat(link);
  if (!file || (file.isSymbolicLink() && readlinkSync(link) === target)) {
    return;
  }
  if (
    !(file.isFile() || file.isSymbolicLink()) ||
    (!legacy(link) && process.env['ZF_REPLACE_LEGACY'] !== '1')
  ) {
    throw new Error(
      `Refusing to replace ${link}. Only for a known old Zedflow launcher, set ZF_REPLACE_LEGACY=1 on sh.`,
    );
  }
};

// Back up the entry itself, keeping relative symlink targets valid.
const save = (link: string, symbolic: boolean): string => {
  const backup = `${link}.legacy-${randomUUID()}`;
  if (symbolic) {
    symlinkSync(readlinkSync(link), backup);
  } else {
    linkSync(link, backup);
  }
  console.log(`Previous Zedflow launcher saved at ${backup}`);
  return backup;
};

const expose = (link: string, target: string): void => {
  mkdirSync(dirname(link), { recursive: true });
  const file = stat(link);
  if (!file) {
    return symlinkSync(target, link);
  }
  if (file.isSymbolicLink() && readlinkSync(link) === target) {
    return;
  }
  const next = `${save(link, file.isSymbolicLink())}.new`;
  symlinkSync(target, next);
  try {
    renameSync(next, link);
  } catch (error) {
    unlinkSync(next);
    throw error;
  }
};

// Reserve only manager-owned names. Never move a checkout or user data out of its original location.
const alongside = (home: string, stage: string | undefined): void => {
  const names = ['tools', 'versions', 'bin', 'installations.json'];
  if (!archiveHome(home) || names.some((name) => stat(join(home, name)))) {
    throw new Error(`Refusing to replace ${home}`);
  }
  if (!stage) {
    return;
  }
  moveEntries(stage, home, names);
};

const moveEntries = (stage: string, home: string, names: string[]): void => {
  const moved: string[] = [];
  try {
    for (const name of names) {
      renameSync(join(stage, name), join(home, name));
      moved.push(name);
    }
  } catch (error) {
    for (const name of moved.reverse()) {
      renameSync(join(home, name), join(stage, name));
    }
    throw error;
  }
};

const managed = (home: string): boolean => {
  if (!stat(home)?.isDirectory() || !stat(join(home, 'installations.json'))?.isFile()) {
    return false;
  }
  accessSync(join(home, 'bin/zf'), constants.X_OK);
  return true;
};

const promote = (home: string, stage: string | undefined): void => {
  if (stat(home)) {
    if (stage || !managed(home)) {
      alongside(home, stage);
    }
  } else if (stage) {
    renameSync(stage, home);
  }
};

const activate = (): void => {
  const [home, link, existing, stage] = process.argv.slice(2);
  if (!home || !link || existing === undefined) {
    throw new Error('Missing installer paths');
  }
  const target = join(home, 'bin/zf');
  validate(link, target);
  if (
    !['', link, target].includes(existing) &&
    !legacy(existing) &&
    process.env['ZF_REPLACE_LEGACY'] !== '1'
  ) {
    throw new Error(`Another zf is on PATH: ${existing}`);
  }
  promote(home, stage);
  if (managed(home)) {
    expose(link, target);
  }
};

try {
  activate();
} catch (error) {
  console.error('Zedflow:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
