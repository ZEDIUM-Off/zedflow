import { ScopePaths } from '@zf/config';
import type { KitActors } from '@zf/kit';
import { parseCliArgs, type ParsedCliArgs } from './args/parser.ts';
import type { CliContext, PnpmRunner } from './commands/context.ts';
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
}

const USAGE_TEXT = [
  'Usage: zf <run|config|auth|models|machines|tools|packages> [options]',
  '',
  'Commands:',
  '  run       Run or resume a durable state machine',
  '  config    Inspect, get, or set layered configuration',
  '  auth      Manage provider credentials (login, status, logout)',
  '  models    List or check registered models',
  '  machines  List, scaffold, inspect, validate, graph, or simulate machines',
  '  tools     List discovered tools across builtin, global, and project scopes',
  '  packages  Manage pnpm packages (add, remove, list)',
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
      ...(this.#options.kitActors !== undefined ? { kitActors: this.#options.kitActors } : {}),
      ...(this.#options.pnpmRunner !== undefined ? { pnpmRunner: this.#options.pnpmRunner } : {}),
    };
  }
}
