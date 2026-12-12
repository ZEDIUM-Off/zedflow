import type { PublicEvent, RunView } from '@zf/client';
import type { TuiBlock, TuiExtension } from './types.ts';
import { Executions } from './executions.ts';
import { inTurn } from './presentation.ts';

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

class AgentReplies {
  readonly #code = new Executions();
  #lastReply: string | undefined;
  #turnCount: unknown;
  #sequence = 0;
  #streaming = false;
  #failed = false;

  public reset(): void {
    this.#streaming = false;
    this.#code.interrupt();
  }

  public view(view: RunView): readonly TuiBlock[] {
    const blocks = this.#code.snapshot(view);
    const failed = view.data['turnFailed'] === true || view.status === 'error';
    const reply = this.#confirmed(view);
    if (reply) {
      blocks.push(reply);
    }
    if (failed && !this.#failed) {
      blocks.push({ text: 'Turn failed. Check the model, credentials and run diagnostics.' });
    }
    this.#failed = failed;
    if (!inTurn(view.state)) {
      this.reset();
    }
    return blocks;
  }

  #confirmed({ data }: RunView): TuiBlock | undefined {
    const reply = data['lastReply'];
    if (
      typeof reply !== 'string' ||
      (reply === this.#lastReply && data['turnCount'] === this.#turnCount)
    ) {
      return undefined;
    }
    this.#lastReply = reply;
    this.#turnCount = data['turnCount'];
    if (!this.#streaming && !reply) {
      return undefined;
    }
    if (!this.#streaming) {
      this.#sequence += 1;
    }
    this.#streaming = false;
    return { key: `reply:${this.#sequence}`, text: reply, format: 'assistant' };
  }

  public event(event: PublicEvent): readonly TuiBlock[] {
    if (event.type === 'model.delta' && typeof event['text'] === 'string') {
      const append = this.#streaming;
      if (!append) {
        this.#sequence += 1;
      }
      this.#streaming = true;
      return [
        {
          key: `reply:${this.#sequence}`,
          text: event['text'],
          format: 'assistant',
          streaming: true,
          append,
        },
      ];
    }
    if (event.type === 'code.progress') {
      return [this.#code.progress(event)];
    }
    if (event.type === 'tool.output' && typeof event['text'] === 'string') {
      return [{ text: event['text'] }];
    }
    return [];
  }
}
