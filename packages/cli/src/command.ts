import type { AuthInteraction } from '@zf/ai';
import { ScopePaths } from '@zf/config';
import type { KitActors } from '@zf/kit';
import { parseCliArgs, type ParsedCliArgs } from './args/parser.ts';
import type { CliContext, GitRunner, PnpmRunner } from './commands/context.ts';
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
  readonly pnpmRunner?: PnpmRunner;
  readonly gitRunner?: GitRunner;
  readonly authInteraction?: AuthInteraction;
}

const USAGE_TEXT = [
  'Usage: zf <run|runs|config|auth|models|machines|tools|packages> [options]',
  '',
  'Commands:',
  '  run       Run or resume a durable state machine',
  '  runs      List, inspect, or read traces for durable runs',
  '  config    Inspect, get, or set layered configuration (global, project, or --machine)',
  '  auth      Manage provider credentials (login [--oauth], status, logout, --profile/--machine)',
  '  models    List or check registered models',
  '  machines  List, scaffold, inspect, validate, graph, or simulate machines',
  '  tools     List discovered tools and replay policies across scopes',
  '  packages  Install, update, remove, or list npm/git/local Zedflow packages',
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
): Pick<CliContext, 'kitActors' | 'pnpmRunner' | 'gitRunner' | 'authInteraction'> => ({
  ...(options.kitActors !== undefined ? { kitActors: options.kitActors } : {}),
  ...(options.pnpmRunner !== undefined ? { pnpmRunner: options.pnpmRunner } : {}),
  ...(options.gitRunner !== undefined ? { gitRunner: options.gitRunner } : {}),
  ...(options.authInteraction !== undefined ? { authInteraction: options.authInteraction } : {}),
});

export class Command {
  readonly #options: CommandOptions;
  readonly #handlers: Readonly<Record<string, CommandHandler>> = createCommandHandlers();

  public constructor(options: CommandOptions = {}) {
    this.#options = options;
  }

  public async run(args: readonly string[]): Promise<number> {
    try {
      const parsed = parseCliArgs(args);
      return await this.#dispatch(parsed);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      this.#createPresenter(args.includes('--json')).error(message);
      return 1;
    }
  }

  async #dispatch(parsed: ParsedCliArgs): Promise<number> {
    const presenter = this.#createPresenter(parsed.flags.json);
    if (parsed.command === undefined || parsed.flags.help) {
      presenter.text(USAGE_TEXT);
      return 0;
    }
    const handler = this.#handlers[parsed.command];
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
