import type { PublicEvent } from '@zf/client';
import type { TuiContext } from './context.ts';
import { parseEvent, sendEvent } from './send.ts';
import { selectModel } from './models.ts';
import { jsonText } from './safe-text.ts';

const help =
  '/quit detach (never STOP) | /event {"type":"EVENT",...} | /prompt text | /steer text | /cancel | /reset confirm | /model [provider/id] | /thinking value | /query name\nEnter sends agent prompt or generic JSON. Shift+Enter/Ctrl+J newline; Up/Down local history; PgUp/PgDn viewport; Ctrl+Home/End top/end.';

const agentCommand = (command: string, value: string): PublicEvent | undefined => {
  const events: Readonly<Record<string, PublicEvent>> = {
    '/prompt': { type: 'PROMPT', text: value },
    '/steer': { type: 'STEER', text: value },
    '/cancel': { type: 'CANCEL' },
    '/reset': { type: 'RESET' },
    '/model': { type: 'SET_MODEL', model: value },
    '/thinking': { type: 'SET_THINKING', thinking: value },
  };
  if (command === '/reset' && value !== 'confirm') {
    throw new Error('Reset discards conversation state. Use /reset confirm');
  }
  return Object.hasOwn(events, command) ? events[command] : undefined;
};

const query = async (context: TuiContext, name: string): Promise<void> => {
  if (!context.client.query || !context.view().contract?.queries.includes(name)) {
    throw new Error('Query not advertised');
  }
  const result = await context.client.query({ ...context.target, name, limit: 100 });
  if (!context.closed()) {
    context.screen.blocks([{ text: `${name} (bounded page):\n${jsonText(result)}` }]);
  }
};

export const execute = async (context: TuiContext, input: string): Promise<void> => {
  const { command, value } = splitInput(input);
  if (command === '/quit') {
    context.exit();
  } else if (command === '/help') {
    context.screen.blocks([{ text: `${help}\nContract: ${jsonText(context.view().contract)}` }]);
  } else if (command === '/model' && !value) {
    await selectModel(context);
  } else if (command === '/query') {
    await query(context, value);
  } else {
    await submit(context, { input, command, value });
  }
};

interface Submission {
  readonly input: string;
  readonly command: string;
  readonly value: string;
}

const splitInput = (input: string): Submission => {
  const trimmed = input.trim();
  const boundary = trimmed.search(/\s/u);
  return {
    input,
    command: boundary < 0 ? trimmed : trimmed.slice(0, boundary),
    value: boundary < 0 ? '' : trimmed.slice(boundary + 1).trim(),
  };
};

const submit = async (context: TuiContext, submission: Submission): Promise<void> => {
  const { input, command, value } = submission;
  const event =
    command === '/event'
      ? parseEvent(value)
      : command.startsWith('/')
        ? agentCommand(command, value)
        : (context.extensions.submit(input, context.view()) ?? parseEvent(input));
  if (!event) {
    throw new Error('Unknown command. Use /help');
  }
  context.screen.blocks([{ text: `You: ${input}` }]);
  await sendEvent(context, event);
};
