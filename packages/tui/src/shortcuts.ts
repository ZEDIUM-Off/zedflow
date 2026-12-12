import { CustomEditor } from './pi-components.ts';
import type { TuiContext } from './context.ts';
import { inTurn } from './presentation.ts';
import { cycleModel, selectModel } from './models.ts';
import { cycleThinking } from './thinking.ts';
import { sendEvent } from './send.ts';
import { errorText } from './safe-text.ts';

const followUp = (context: TuiContext, editor: CustomEditor): void => {
  const text = editor.getExpandedText().trim();
  if (!text) {
    return;
  }
  if (!inTurn(context.view().state) || text.startsWith('/')) {
    editor.setText('');
    editor.onSubmit?.(text);
    return;
  }
  try {
    context.screen.followUps.queue(context.view(), text);
    editor.addToHistory(text);
    editor.setText('');
  } catch (error) {
    context.screen.message(errorText(error));
  }
};

export const bindShortcuts = (context: TuiContext): void => {
  const { screen } = context;
  const editor = context.screen.editor;
  if (!(editor instanceof CustomEditor)) {
    return;
  }
  const run = (action: Promise<void>): void => {
    void action.catch((error: unknown) => {
      if (!context.closed()) {
        screen.message(errorText(error));
      }
    });
  };
  controls(context, editor, run);
  editor.onAction('app.model.select', () => run(selectModel(context)));
  editor.onAction('app.thinking.cycle', () => run(cycleThinking(context)));
  editor.onAction('app.model.cycleForward', () => run(cycleModel(context, 1)));
  editor.onAction('app.model.cycleBackward', () => run(cycleModel(context, -1)));
};

const controls = (
  context: TuiContext,
  editor: CustomEditor,
  run: (action: Promise<void>) => void,
): void => {
  const { screen } = context;
  const restore = (): void => {
    const text = screen.followUps.restore();
    if (text) {
      editor.setText([text, editor.getExpandedText()].filter(Boolean).join('\n\n'));
    }
  };
  editor.onCtrlD = context.exit;
  editor.onEscape = () => {
    if (inTurn(context.view().state)) {
      restore();
      run(sendEvent(context, { type: 'CANCEL' }));
    }
  };
  editor.onAction('app.tools.expand', () => screen.expand());
  editor.onAction('app.message.followUp', () => followUp(context, editor));
  editor.onAction('app.message.dequeue', restore);
};
