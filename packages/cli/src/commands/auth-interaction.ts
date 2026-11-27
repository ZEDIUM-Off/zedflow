import { createInterface } from 'node:readline/promises';
import type {
  AuthEvent,
  AuthFileStorage,
  AuthInteraction,
  AuthPrompt,
  CredentialStore,
} from '@zf/ai';
import type { CliPresenter } from '../output/presenter.ts';

export interface TerminalAuthInteractionOptions {
  readonly input?: NodeJS.ReadableStream;
  readonly output?: NodeJS.WritableStream;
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
  read: async () => storage.get(targetKey),
  list: async () => {
    const entry = await storage.get(targetKey);
    return entry !== undefined ? [{ providerId: targetKey, type: entry.type }] : [];
  },
  modify: async (_providerId, fn) => storage.modify(targetKey, fn),
  delete: async () => {
    await storage.remove(targetKey);
  },
});

export class TerminalAuthInteraction implements AuthInteraction {
  readonly #presenter: CliPresenter;
  readonly #input: NodeJS.ReadableStream;
  readonly #output: NodeJS.WritableStream;

  public constructor(presenter: CliPresenter, options: TerminalAuthInteractionOptions = {}) {
    this.#presenter = presenter;
    this.#input = options.input ?? process.stdin;
    this.#output = options.output ?? process.stdout;
  }

  public notify(event: AuthEvent): void {
    this.#presenter.text(formatAuthEvent(event));
  }

  public async prompt(prompt: AuthPrompt): Promise<string> {
    if (prompt.type === 'select') {
      this.#presenter.text(formatSelectPrompt(prompt));
      const answer = await this.#ask('Select option: ', prompt.signal);
      return resolveSelectAnswer(answer, prompt.options);
    }
    const hint = prompt.placeholder !== undefined ? ` (${prompt.placeholder})` : '';
    return (await this.#ask(`${prompt.message}${hint}: `, prompt.signal)).trim();
  }

  async #ask(question: string, signal: AbortSignal | undefined): Promise<string> {
    const rl = createInterface({ input: this.#input, output: this.#output });
    try {
      return signal !== undefined
        ? await rl.question(question, { signal })
        : await rl.question(question);
    } finally {
      rl.close();
    }
  }
}
