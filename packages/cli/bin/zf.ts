#!/usr/bin/env node
import { Command } from '../src/index.ts';

const exitCode = await new Command().run(process.argv.slice(2));
process.exitCode = exitCode;
