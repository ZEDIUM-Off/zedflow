import type { PublicEvent, RunView } from '@zf/client';
import type { TuiBlock, TuiExtension } from './types.ts';
import { jsonText } from './safe-text.ts';

/** Pi-like interaction over the public agent v1 contract, not an agent/host dependency. */
export const agentExtension: TuiExtension = {
  id: 'agent',
  match: { contract: { id: 'agent', version: 1 } },
  create: () => {
    const replies = new AgentReplies();
    return {
      view: (view) => replies.view(view),
      event: (event) => replies.event(event),
      submit: (text, view) => ({ type: inTurn(view.state) ? 'STEER' : 'PROMPT', text }),
      reset: () => replies.reset(),
    };
  },
};

const inTurn = (state: unknown): boolean =>
  typeof state === 'object' && state !== null && Object.hasOwn(state, 'turn');

class AgentReplies {
  #lastReply: string | undefined;
  #turnCount: unknown;
  #sequence = 0;
  #streaming = false;

  public reset(): void {
    this.#streaming = false;
  }

  public view(view: RunView): readonly TuiBlock[] {
    const blocks = this.#view(view);
    if (!inTurn(view.state)) {
      this.reset();
    }
    return blocks;
  }

  #view(view: RunView): readonly TuiBlock[] {
    const status: TuiBlock = {
      key: 'status',
      text: `Model: ${jsonText(view.data['model'])} | Thinking: ${jsonText(view.data['thinking'])}\nUsage: ${jsonText(view.data['usage'])} | Turns: ${jsonText(view.data['turnCount'])}`,
    };
    if (
      typeof view.data['lastReply'] !== 'string' ||
      (view.data['lastReply'] === this.#lastReply && view.data['turnCount'] === this.#turnCount)
    ) {
      return [status];
    }
    this.#lastReply = view.data['lastReply'];
    this.#turnCount = view.data['turnCount'];
    if (!this.#streaming) {
      this.#sequence += 1;
    }
    this.#streaming = false;
    return [status, { key: `reply:${this.#sequence}`, text: this.#lastReply, format: 'markdown' }];
  }

  public event(event: PublicEvent): readonly TuiBlock[] {
    if (event.type === 'model.delta' && typeof event['text'] === 'string') {
      return [this.#delta(event['text'])];
    }
    if (event.type === 'code.progress') {
      return [{ text: `Progress: ${jsonText(event['phase'])}\n${jsonText(event['entry'])}` }];
    }
    if (event.type === 'tool.output' && typeof event['text'] === 'string') {
      return [{ text: `Tool output:\n${event['text']}` }];
    }
    return [];
  }

  #delta(text: string): TuiBlock {
    const append = this.#streaming;
    if (!append) {
      this.#sequence += 1;
      this.#streaming = true;
    }
    return { key: `reply:${this.#sequence}`, text, format: 'markdown', append };
  }
}
