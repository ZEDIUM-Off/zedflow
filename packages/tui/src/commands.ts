import type { PublicEvent } from '@zf/client';
import type { TuiContext } from './context.ts';
import { Panel } from './panel.ts';
import { captureConnection, parseEvent, sendEvent } from './send.ts';
import { selectModel } from './models.ts';
import { loginOAuth } from './auth.ts';
import { selectThinking } from './thinking.ts';
import { commands } from './editor.ts';
import { isAgent } from './presentation.ts';
import { jsonText } from './safe-text.ts';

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
  const current = captureConnection(context);
  const result = await context.client.query({ ...context.target, name, limit: 100 });
  if (current()) {
    context.screen.blocks([{ text: `${name} (bounded page):\n${jsonText(result)}` }]);
  }
};

const inspect = ({ screen, view }: TuiContext): void => {
  screen.inspecting = !screen.inspecting;
  if (!screen.inspecting) {
    screen.diagnostics.clear();
  }
  screen.view(view());
  screen.message(
    screen.inspecting ? 'Machine activity visible · /inspect to hide' : 'Machine activity hidden',
  );
};

const help = Object.entries(commands)
  .map(([name, description]) => `/${name}  ${description}`)
  .join('\n');

const local = (context: TuiContext, command: string, value: string): boolean => {
  const view = context.view();
  const show = (text: string): void => context.screen.blocks([{ text }]);
  const actions: Record<string, () => void> = {
    '/help': () =>
      show(
        isAgent(view)
          ? help
          : `/event {"type":"EVENT",...} | /query name | /panel id | /quit\nContract: ${jsonText(view.contract)}`,
      ),
    '/state': () => show(`State: ${jsonText(view.state)}`),
    '/usage': () =>
      show(`Usage · ${jsonText(view.data['turnCount'])} turns\n${jsonText(view.data['usage'])}`),
    '/workspace': () =>
      show(
        `Workspace · ${jsonText(view.data['revision'] ?? 'no revision')}\n${context.screen.transcript.workspace()}`,
      ),
    '/panel': () => context.screen.focus(new Panel(context, value)),
    '/inspect': () => inspect(context),
    '/quit': context.exit,
  };
  if (command === '/thinking' && !value && isAgent(view)) {
    actions[command] = () => selectThinking(context);
  }
  if (!Object.hasOwn(actions, command)) {
    return false;
  }
  actions[command]?.();
  return true;
};

const interactive = (
  context: TuiContext,
  command: string,
  value: string,
): Promise<void> | undefined => {
  if (command === '/login' && isAgent(context.view())) {
    return loginOAuth(context, value);
  }
  if (command === '/model' && !value.includes('/') && isAgent(context.view())) {
    return selectModel(context, value);
  }
  return command === '/query' ? query(context, value) : undefined;
};

export const execute = async (context: TuiContext, input: string): Promise<void> => {
  const trimmed = input.trim();
  const boundary = trimmed.search(/\s/u);
  const command = boundary < 0 ? trimmed : trimmed.slice(0, boundary);
  const value = boundary < 0 ? '' : trimmed.slice(boundary + 1).trim();
  if (local(context, command, value)) {
    return;
  }
  const handled = interactive(context, command, value);
  await (handled ?? submit(context, input, command, value));
};

const submit = async (
  context: TuiContext,
  input: string,
  command: string,
  value: string,
): Promise<void> => {
  const event =
    command === '/event'
      ? parseEvent(value)
      : command.startsWith('/')
        ? agentCommand(command, value)
        : (context.extensions.submit(input, context.view()) ?? parseEvent(input));
  if (!event) {
    throw new Error('Unknown command. Use /help');
  }
  if (!isAgent(context.view())) {
    context.screen.blocks([{ text: `You: ${input}` }]);
  }
  await sendEvent(context, event);
};
