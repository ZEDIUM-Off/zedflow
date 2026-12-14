import { distributionCommand } from './distribution/version-command.ts';
import { routeClient } from './commands/routes.ts';
import type { AuthInteraction } from '@zf/ai';
import { ScopePaths } from '@zf/config';
import type { KitActors } from '@zf/kit';
import { parseCliArgs, type ParsedCliArgs } from './args/parser.ts';
import type { CliContext } from './commands/context.ts';
import { loadLocalDefaultCommand } from './commands/default-command.ts';
import { type CommandHandler, createCommandHandlers } from './commands/registry.ts';
import { CliPresenter, type CommandWriter } from './output/presenter.ts';

export type { CommandWriter };

export interface CommandOptions {
  readonly stdout?: CommandWriter;
  readonly stderr?: CommandWriter;
  readonly cwd?: string;
  readonly globalDir?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly kitActors?: Partial<KitActors>;
  readonly authInteraction?: AuthInteraction;
}

const USAGE_TEXT = [
  'Usage: zf <run|runs|config|auth|models|machines|docs|roots|serve|tui> [options]',
  '',
  'Commands:',
  '  version   Show the distribution, ZCP and optional --packages (short: --version)',
  '  install, versions, use, update, rollback, uninstall, doctor   Manage Zedflow (zf versions --help)',
  '  docs      Read, locate (docs path), or browse (docs [page.md] --open) the installed handbook',
  '  run       Run or resume a durable state machine',
  '  runs      List, inspect, or read code and traces for durable runs',
  '  config    Validate, inspect, or get layered configuration',
  '  auth      Manage provider credentials (login [--oauth], status, logout, --profile/--machine)',
  '  models    List or check registered models',
  '  machines  List, inspect, validate, graph, or simulate machines',
  '',
  '  roots     List explicitly registered roots: zf roots list',
  '  serve     Serve registered roots, or one exact directory: zf serve . [--machine id]',
  '  tui       Open a machine (default: agent) or attach with --attach <runId>',
  '',
  'Client Options:',
  '  --connect <socket>     Use a Unix endpoint instead of local configuration',
  '  --root <id>            Select a registered root by opaque identifier',
  '  runs read|check|send <runId> [--event <JSON>] [--request-id <id>]',
  '  runs query <runId> <name> [--input <JSON>] [--limit <n>] [--cursor <cursor>]',
  '  --zcp                  Expose only this run and its descendants (zf run)',
  '  --socket <path>        Use an owner-only Unix socket instead of stdio',
  '  --structure            Expose statechart topology, tags and activity identifiers',
  '  --allow-start          Permit launches on a root or machine endpoint',
  '  --allow-control        Permit checks, resume and declared events (read only by default)',
  '',
  'Run Options:',
  '  --resume <runId>       Resume an existing durable run',
  '  --request-id <id>      Deduplicate start or followup send retries',
  '  --restart-limit <n>    Maximum automatic retries for safe effects',
  '  --ephemeral            Run in memory without writing checkpoints',
  '  --trace                Enable JSONL trace output in ephemeral mode',
  '',
  'Global Options:',
  '  --cwd <dir>         Override project working directory',
  '  --global-dir <dir>  Override global ~/.zedflow directory',
  '  --json              Emit strict JSON output',
  '  -h, --help          Show help',
].join('\n');

const buildCollaborators = (
  options: CommandOptions,
): Pick<CliContext, 'kitActors' | 'authInteraction'> => ({
  ...(options.kitActors !== undefined ? { kitActors: options.kitActors } : {}),
  ...(options.authInteraction !== undefined ? { authInteraction: options.authInteraction } : {}),
});

const hasJsonFlag = (args: readonly string[]): boolean => {
  const endOfFlags = args.indexOf('--');
  const flagSlice = endOfFlags === -1 ? args : args.slice(0, endOfFlags);
  return flagSlice.includes('--json');
};

const lookupHandler = (
  handlers: Readonly<Record<string, CommandHandler>>,
  command: string,
): CommandHandler | undefined => (Object.hasOwn(handlers, command) ? handlers[command] : undefined);

export class Command {
  readonly #options: CommandOptions;
  readonly #handlers: Readonly<Record<string, CommandHandler>> = createCommandHandlers();

  public constructor(options: CommandOptions = {}) {
    this.#options = options;
  }

  public async run(args: readonly string[]): Promise<number> {
    let effectiveArgs = args;
    try {
      const status = await distributionCommand(args, this.#createPresenter(hasJsonFlag(args)));
      if (status !== undefined) {
        return status;
      }
      effectiveArgs = await this.#resolveArgs(args);
      const parsed = parseCliArgs(effectiveArgs);
      return await this.#dispatch(parsed);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.#createPresenter(hasJsonFlag(effectiveArgs)).error(message);
      return 1;
    }
  }

  async #resolveArgs(args: readonly string[]): Promise<readonly string[]> {
    if (args.length > 0) {
      return args;
    }
    const defaultCommand = await loadLocalDefaultCommand({
      ...(this.#options.cwd !== undefined ? { cwd: this.#options.cwd } : {}),
      ...(this.#options.globalDir !== undefined ? { globalDir: this.#options.globalDir } : {}),
    });
    return defaultCommand ?? args;
  }

  async #dispatch(parsed: ParsedCliArgs): Promise<number> {
    const presenter = this.#createPresenter(parsed.flags.json);
    if (parsed.command === undefined || parsed.flags.help) {
      presenter.text(USAGE_TEXT);
      return 0;
    }
    const handler = routeClient(parsed) ?? lookupHandler(this.#handlers, parsed.command);
    if (handler === undefined) {
      presenter.error(`Unknown command: ${parsed.command}\n${USAGE_TEXT}`);
      return 1;
    }
    return handler.execute(this.#createContext(parsed, presenter), parsed);
  }

  #createPresenter(json: boolean): CliPresenter {
    return new CliPresenter({
      ...(this.#options.stdout !== undefined ? { stdout: this.#options.stdout } : {}),
      ...(this.#options.stderr !== undefined ? { stderr: this.#options.stderr } : {}),
      json,
    });
  }

  #createContext(parsed: ParsedCliArgs, presenter: CliPresenter): CliContext {
    const cwd = parsed.flags.cwd ?? this.#options.cwd;
    const globalDir = parsed.flags.globalDir ?? this.#options.globalDir;
    const paths = new ScopePaths({
      ...(cwd !== undefined ? { cwd } : {}),
      ...(globalDir !== undefined ? { globalDir } : {}),
    });
    return {
      paths,
      presenter,
      env: this.#options.env ?? process.env,
      ...buildCollaborators(this.#options),
    };
  }
}
