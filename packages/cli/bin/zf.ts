#!/usr/bin/env node
import { Console } from 'node:console';
import { Command, parseCliArgs } from '../src/index.ts';

// Keep ordinary configuration and machine logging off protocol and JSON stdout in this process only.
const args = process.argv.slice(2);
try {
  const { command, flags } = parseCliArgs(args);
  if (
    args.length === 0 ||
    (!flags.socket && (command === 'serve' || command === 'serv' || flags.zcp))
  ) {
    globalThis.console = new Console(process.stderr, process.stderr);
  }
} catch {
  // Command owns reporting invalid arguments.
}
process.exitCode = await new Command().run(args);
