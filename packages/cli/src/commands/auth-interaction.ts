import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import type {
  AuthEvent,
  AuthFileStorage,
  AuthInteraction,
  AuthPrompt,
  CredentialStore,
} from '@zf/ai';
import type { CliPresenter } from '../output/presenter.ts';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEVICE_ID_FILE_MODE = 0o600;
const DEVICE_ID_DIR_MODE = 0o700;

export interface TerminalAuthInteractionOptions {
  readonly input?: NodeJS.ReadableStream;
  readonly output?: NodeJS.WritableStream;
  readonly signal?: AbortSignal;
}

const formatAuthEvent = (event: AuthEvent): string => {
  switch (event.type) {
    case 'auth_url':
      return event.instructions !== undefined
        ? `Open this URL to authenticate: ${event.url}\n${event.instructions}`
        : `Open this URL to authenticate: ${event.url}`;
    case 'device_code':
      return `Visit ${event.verificationUri} and enter code: ${event.userCode}`;
    case 'progress':
      return event.message;
    case 'info': {
      const links = (event.links ?? []).map((link) =>
        link.label !== undefined ? `${link.label}: ${link.url}` : link.url,
      );
      return links.length > 0 ? `${event.message}\n${links.join('\n')}` : event.message;
    }
  }
};

const formatSelectPrompt = (prompt: Extract<AuthPrompt, { readonly type: 'select' }>): string => {
  const lines = prompt.options.map((opt, index) => {
    const desc = opt.description !== undefined ? ` - ${opt.description}` : '';
    return `${String(index + 1)}. ${opt.label}${desc}`;
  });
  return `${prompt.message}\n${lines.join('\n')}`;
};

const resolveSelectAnswer = (
  raw: string,
  options: readonly { readonly id: string; readonly label: string }[],
): string => {
  const trimmed = raw.trim();
  const byId = options.find((opt) => opt.id === trimmed);
  if (byId !== undefined) {
    return byId.id;
  }
  const numeric = Number(trimmed);
  const byIndex = Number.isInteger(numeric) ? options[numeric - 1] : undefined;
  if (byIndex !== undefined) {
    return byIndex.id;
  }
  throw new Error(`Invalid selection "${trimmed}"`);
};

export const createTargetedCredentialStore = (
  storage: AuthFileStorage,
  targetKey: string,
): CredentialStore => ({
  read: async (_providerId, options) => {
    options?.signal?.throwIfAborted();
    return storage.get(targetKey);
  },
  list: async (options) => {
    options?.signal?.throwIfAborted();
    const entry = await storage.get(targetKey);
    return entry !== undefined ? [{ providerId: targetKey, type: entry.type }] : [];
  },
  modify: async (_providerId, fn, options) => {
    options?.signal?.throwIfAborted();
    return storage.modify(targetKey, async (current) => {
      options?.signal?.throwIfAborted();
      const next = await fn(current);
      options?.signal?.throwIfAborted();
      return next;
    });
  },
  delete: async (_providerId, options) => {
    options?.signal?.throwIfAborted();
    await storage.remove(targetKey);
  },
});

export const toPlainAuthInteraction = (interaction: AuthInteraction): AuthInteraction => ({
  ...(interaction.signal !== undefined ? { signal: interaction.signal } : {}),
  notify: (event: AuthEvent) => {
    interaction.notify(event);
  },
  prompt: (prompt: AuthPrompt) => interaction.prompt(prompt),
});

export const getOrCreateDeviceId = (globalDir: string): string => {
  const filePath = join(globalDir, 'device-id');
  try {
    const existing = readFileSync(filePath, 'utf8').trim();
    if (UUID_PATTERN.test(existing)) {
      return existing;
    }
  } catch {
    // Missing or unreadable device-id file is created below.
  }
  const deviceId = randomUUID();
  mkdirSync(globalDir, { recursive: true, mode: DEVICE_ID_DIR_MODE });
  writeFileSync(filePath, `${deviceId}\n`, { encoding: 'utf8', mode: DEVICE_ID_FILE_MODE });
  return deviceId;
};

const combineSignals = (
  primary: AbortSignal | undefined,
  secondary: AbortSignal | undefined,
): AbortSignal | undefined => {
  if (primary !== undefined && secondary !== undefined) {
    return AbortSignal.any([primary, secondary]);
  }
  return primary ?? secondary;
};

export class TerminalAuthInteraction implements AuthInteraction {
  readonly #presenter: CliPresenter;
  readonly #input: NodeJS.ReadableStream;
  readonly #output: NodeJS.WritableStream;
  public readonly signal?: AbortSignal;

  public constructor(presenter: CliPresenter, options: TerminalAuthInteractionOptions = {}) {
    this.#presenter = presenter;
    this.#input = options.input ?? process.stdin;
    this.#output = options.output ?? process.stdout;
    if (options.signal !== undefined) {
      this.signal = options.signal;
    }
  }

  public readonly notify = (event: AuthEvent): void => {
    this.#presenter.text(formatAuthEvent(event));
  };

  public readonly prompt = async (prompt: AuthPrompt): Promise<string> => {
    if (prompt.type === 'select') {
      this.#presenter.text(formatSelectPrompt(prompt));
      const answer = await this.#ask('Select option: ', prompt.signal);
      return resolveSelectAnswer(answer, prompt.options);
    }
    const hint = prompt.placeholder !== undefined ? ` (${prompt.placeholder})` : '';
    return (await this.#ask(`${prompt.message}${hint}: `, prompt.signal)).trim();
  };

  async #ask(question: string, signal: AbortSignal | undefined): Promise<string> {
    const rl = createInterface({ input: this.#input, output: this.#output });
    const effectiveSignal = combineSignals(this.signal, signal);
    try {
      return effectiveSignal !== undefined
        ? await rl.question(question, { signal: effectiveSignal })
        : await rl.question(question);
    } finally {
      rl.close();
    }
  }
}
