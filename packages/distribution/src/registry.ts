import { existsSync, lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { readJson } from './manifest.ts';
import { select, version } from './versions.ts';

const id = z.union([version, z.literal('local')]);
const state = z.strictObject({
  active: id.optional(),
  previous: id.optional(),
  local: z.string().refine(isAbsolute).optional(),
  archives: z.record(version, z.string().regex(/^[a-f0-9]{64}$/)),
});
export const installHome = (): string => {
  const data = process.env['XDG_DATA_HOME'] ?? join(homedir(), '.local/share');
  const home = process.env['ZF_INSTALL_HOME'] ?? join(data, 'zedflow');
  if (!isAbsolute(home)) {
    throw new Error('Use an absolute ZF_INSTALL_HOME');
  }
  return resolve(home);
};

const acquire = (lock: string): void => {
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') {
      throw new Error(
        `Installation locked at ${lock}. Check for another installer; see the installation guide for recovery.`,
      );
    }
    throw error;
  }
};

export class Registry {
  public readonly home: string;
  public readonly state: z.infer<typeof state>;
  readonly #file: string;
  #added?: string;
  #removed?: string;
  public constructor(home: string) {
    this.home = home;
    this.#file = join(home, 'installations.json');
    this.state = existsSync(this.#file) ? state.parse(readJson(this.#file)) : { archives: {} };
  }
  public static async change<T>(
    home: string,
    edit: (registry: Registry) => Promise<T>,
  ): Promise<T> {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    const lock = join(home, '.changing');
    acquire(lock);
    try {
      const registry = new Registry(home);
      return await registry.#commit(lock, edit);
    } finally {
      rmSync(lock, { recursive: true, force: true });
    }
  }
  async #commit<T>(lock: string, edit: (registry: Registry) => Promise<T>): Promise<T> {
    let committed = false;
    try {
      const result = await edit(this);
      const temp = join(lock, 'state');
      writeFileSync(temp, JSON.stringify(state.parse(this.state), null, 2));
      renameSync(temp, this.#file);
      committed = true;
      return result;
    } finally {
      const discard = committed ? this.#removed : this.#added;
      if (discard) {
        rmSync(discard, { recursive: true, force: true });
      }
    }
  }
  public ids(): string[] {
    return [...Object.keys(this.state.archives), ...(this.state.local ? ['local'] : [])];
  }
  public resolve(target: string): string {
    if (target === 'local' && this.state.local) {
      return 'local';
    }
    return select(Object.keys(this.state.archives), target);
  }
  public folder(v: string): string {
    const base = join(this.home, 'versions');
    if (lstatSync(base, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new Error('Refusing linked versions directory');
    }
    return join(base, version.parse(v));
  }
  public entry(target = this.state.active): string {
    if (!target) {
      throw new Error('No active distribution. Run zf use <version>.');
    }
    if (target === 'local' && this.state.local) {
      return join(this.state.local, 'packages/cli/bin/zf.ts');
    }
    if (!Object.hasOwn(this.state.archives, target)) {
      throw new Error(`Not installed: ${target}`);
    }
    return join(this.folder(target), 'packages/cli/bin/zf.mjs');
  }
  public activate(target: string): void {
    if (target !== this.state.active) {
      this.state.previous = this.state.active;
      this.state.active = id.parse(target);
    }
  }
  public add(v: string, stage: string, checksum: string): void {
    const folder = this.folder(v);
    if (Object.hasOwn(this.state.archives, v)) {
      throw new Error(`Already installed: ${v}`);
    }
    if (existsSync(folder)) {
      throw new Error(`Unregistered folder: ${folder}. See the installation guide for recovery.`);
    }
    mkdirSync(join(this.home, 'versions'), { recursive: true });
    renameSync(stage, folder);
    this.#added = folder;
    this.state.archives[v] = checksum;
  }
  public remove(target: string): void {
    if (this.state.active === target) {
      throw new Error('Switch away from the active installation first');
    }
    this.entry(target);
    if (target === 'local') {
      delete this.state.local;
    } else {
      this.#removed = this.folder(target);
      delete this.state.archives[target];
    }
    if (target === this.state.previous) {
      delete this.state.previous;
    }
  }
}
