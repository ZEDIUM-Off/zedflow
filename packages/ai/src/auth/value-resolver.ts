export type AuthValueKind = 'command' | 'env' | 'literal';

export type CommandRunner = (command: string, signal?: AbortSignal) => Promise<string | undefined>;

export interface AuthValueResolverOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly commandRunner?: CommandRunner;
}

const ENV_VAR_PATTERN = /^\$(?:\{([A-Za-z_][A-Za-z0-9_]*)\}|([A-Za-z_][A-Za-z0-9_]*))$/;

const extractEnvVarName = (raw: string): string | undefined => {
  const match = ENV_VAR_PATTERN.exec(raw);
  return match?.[1] ?? match?.[2];
};

export class AuthValueResolver {
  readonly #env: Readonly<Record<string, string | undefined>>;
  readonly #commandRunner: CommandRunner | undefined;

  public constructor(options: AuthValueResolverOptions = {}) {
    this.#env = options.env ?? {};
    this.#commandRunner = options.commandRunner;
  }

  public classify(raw: string): AuthValueKind {
    if (raw.startsWith('!')) {
      return 'command';
    }
    if (extractEnvVarName(raw) !== undefined) {
      return 'env';
    }
    return 'literal';
  }

  public async resolve(raw: string, signal?: AbortSignal): Promise<string | undefined> {
    if (signal?.aborted) {
      throw new Error('Auth value resolution aborted');
    }
    if (raw.startsWith('!')) {
      return this.#resolveCommand(raw.slice(1).trim(), signal);
    }
    const envName = extractEnvVarName(raw);
    if (envName !== undefined) {
      const value = this.#env[envName];
      return value !== undefined && value.length > 0 ? value : undefined;
    }
    return raw.length > 0 ? raw : undefined;
  }

  public async resolveRecord(
    values: Readonly<Record<string, string>>,
    signal?: AbortSignal,
  ): Promise<Record<string, string>> {
    const resolved: Record<string, string> = {};
    for (const [key, raw] of Object.entries(values)) {
      const value = await this.resolve(raw, signal);
      if (value !== undefined) {
        resolved[key] = value;
      }
    }
    return resolved;
  }

  async #resolveCommand(command: string, signal?: AbortSignal): Promise<string | undefined> {
    if (command.length === 0) {
      throw new Error('Auth command value must include a command after "!"');
    }
    if (this.#commandRunner === undefined) {
      throw new Error(
        'Command-based auth resolution is disabled; pass an explicit commandRunner to enable "!command" values',
      );
    }
    const output = await this.#commandRunner(command, signal);
    const trimmed = output?.trim();
    return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
  }
}
