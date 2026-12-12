import type { ParsedCliArgs } from '../args/parser.ts';
import { AuthCommand } from './auth.ts';
import { ConfigCommand } from './config.ts';
import type { CliContext } from './context.ts';
import { DocsCommand } from './docs.ts';
import { ClientCommand, ServeCommand } from './routes.ts';
import { MachinesCommand } from './machines.ts';
import { ModelsCommand } from './models.ts';
import { RunCommand } from './run.ts';
import { RunsCommand } from './runs.ts';

export interface CommandHandler {
  readonly execute: (ctx: CliContext, parsed: ParsedCliArgs) => Promise<number>;
}

export const createCommandHandlers = (): Readonly<Record<string, CommandHandler>> => ({
  docs: new DocsCommand(),
  projects: new ClientCommand(),
  tui: new ClientCommand(),
  serve: new ServeCommand(),
  serv: new ServeCommand(),
  run: new RunCommand(),
  runs: new RunsCommand(),
  config: new ConfigCommand(),
  auth: new AuthCommand(),
  models: new ModelsCommand(),
  machines: new MachinesCommand(),
});
