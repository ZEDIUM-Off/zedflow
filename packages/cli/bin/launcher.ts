#!/usr/bin/env node
import { chmodSync, copyFileSync, constants, mkdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { display } from '../src/distribution/display.ts';
import { join } from 'node:path';
import { manage, manages } from '../src/distribution/manager.ts';
import { installHome, Registry } from '../src/distribution/registry.ts';

const setup = (): void => {
  const bin = join(installHome(), 'bin');
  const path = join(bin, 'zf.mjs');
  mkdirSync(bin, { recursive: true, mode: 0o700 });
  copyFileSync(import.meta.filename, path, constants.COPYFILE_EXCL);
  try {
    chmodSync(path, 0o755);
    symlinkSync('zf.mjs', join(bin, 'zf'));
  } catch (error) {
    unlinkSync(path);
    throw error;
  }
  console.log(`Add ${bin} to PATH. Run zf install release, then zf use release.`);
};

const launch = (args: string[]): void => {
  const registry = new Registry(installHome());
  const entry = registry.entry();
  if (!process.execve) {
    throw new Error('This launcher requires POSIX execve');
  }
  process.env['ZF_ACTIVE_INSTALLATION'] = registry.state.active === 'local' ? 'linked' : 'managed';
  process.execve(process.execPath, [process.execPath, entry, ...args]);
};

const args = process.argv.slice(2);
try {
  if (args[0] === 'setup' && args.length === 1) {
    setup();
  } else if (manages(args[0])) {
    const result = await manage(args);
    console.log(args.includes('--json') ? JSON.stringify(result) : display(result));
  } else {
    launch(args);
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(args.includes('--json') ? JSON.stringify({ error: message }) : message);
  process.exitCode = 1;
}
