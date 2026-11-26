import { redactSensitive } from '@zf/config';

export interface CommandWriter {
  readonly write: (chunk: string) => void;
}

export interface CliPresenterOptions {
  readonly stdout?: CommandWriter;
  readonly stderr?: CommandWriter;
  readonly json?: boolean;
}

const ensureTrailingNewline = (text: string): string => (text.endsWith('\n') ? text : `${text}\n`);

const formatScalar = (value: unknown): string => {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  return JSON.stringify(value);
};

const formatHuman = (value: unknown): string => {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => formatScalar(item)).join('\n');
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value)
      .map(([key, entry]) => `${key}: ${formatScalar(entry)}`)
      .join('\n');
  }
  return formatScalar(value);
};

export class CliPresenter {
  readonly #stdout: CommandWriter;
  readonly #stderr: CommandWriter;
  readonly #json: boolean;

  public constructor(options: CliPresenterOptions = {}) {
    this.#stdout = options.stdout ?? process.stdout;
    this.#stderr = options.stderr ?? process.stderr;
    this.#json = options.json ?? false;
  }

  public get isJson(): boolean {
    return this.#json;
  }

  public data(payload: unknown, humanText?: string): void {
    const safe = redactSensitive(payload);
    if (this.#json) {
      this.#stdout.write(`${JSON.stringify(safe, null, 2)}\n`);
      return;
    }
    const output = humanText ?? formatHuman(safe);
    this.#stdout.write(ensureTrailingNewline(output));
  }

  public text(content: string): void {
    this.#stdout.write(ensureTrailingNewline(content));
  }

  public error(message: string, details?: unknown): void {
    if (this.#json) {
      const safeDetails = details !== undefined ? redactSensitive(details) : undefined;
      const body = {
        ok: false,
        error: message,
        ...(safeDetails !== undefined ? { details: safeDetails } : {}),
      };
      this.#stderr.write(`${JSON.stringify(body, null, 2)}\n`);
      return;
    }
    this.#stderr.write(ensureTrailingNewline(`Error: ${message}`));
  }
}
