export interface CommandWriter {
  readonly write: (chunk: string) => void;
}

export interface CommandOptions {
  readonly stdout?: CommandWriter;
  readonly stderr?: CommandWriter;
}

const usage = 'Usage: zf <run|config|auth|models|machines|tools|packages> [options]\n';

export class Command {
  readonly #stdout: CommandWriter;
  readonly #stderr: CommandWriter;

  public constructor(options: CommandOptions = {}) {
    this.#stdout = options.stdout ?? process.stdout;
    this.#stderr = options.stderr ?? process.stderr;
  }

  public async run(args: readonly string[]): Promise<number> {
    if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
      this.#stdout.write(usage);
      return 0;
    }
    this.#stderr.write(`Unknown command: ${args[0]}\n${usage}`);
    return 1;
  }
}
