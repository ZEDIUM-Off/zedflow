import type { PublicEvent, SendResult } from '@zf/client';
import type { TuiContext } from './context.ts';
import { jsonText } from './safe-text.ts';
import { isAgent } from './presentation.ts';

export const echo = ({ screen }: TuiContext, event: PublicEvent): void => {
  if (event.type === 'CANCEL' || event.type === 'RESET') {
    screen.followUps.pause();
  }
  if ((event.type === 'PROMPT' || event.type === 'STEER') && typeof event['text'] === 'string') {
    screen.blocks([{ format: 'user', text: event['text'] }]);
  }
};

export const receipt = (context: TuiContext, event: PublicEvent, result?: SendResult): void => {
  const { screen } = context;
  const agent = isAgent(context.view());
  if (!agent || screen.inspecting) {
    const log = agent ? screen.diagnostics : screen.transcript;
    log.push({ text: `Sent ${event.type}: ${jsonText(result)}` });
    screen.tui.requestRender();
  }
  const status = result?.status ?? 'unavailable';
  if (status !== 'applied') {
    throw new Error(`${event.type}: ${status}`);
  }
  if (agent) {
    acknowledge(screen, event);
  }
};

const acknowledge = (screen: TuiContext['screen'], event: PublicEvent): void => {
  if (event.type === 'RESET') {
    screen.transcript.clear();
    screen.followUps.restore();
    screen.message('Conversation cleared');
  }
  if (event.type === 'CANCEL') {
    screen.message('Interrupted');
  }
};
