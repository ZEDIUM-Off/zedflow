import { SelectList, type SelectItem } from '@earendil-works/pi-tui';
import type { TuiContext } from './context.ts';
import { safeText, errorText } from './safe-text.ts';
import { selectTheme } from './theme.ts';
import { sendEvent } from './send.ts';

const modelItem = (value: unknown): SelectItem[] => {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('provider' in value) ||
    !('id' in value) ||
    typeof value.provider !== 'string' ||
    typeof value.id !== 'string'
  ) {
    return [];
  }
  const model = `${value.provider}/${value.id}`;
  return [{ value: model, label: safeText(model) }];
};

export const selectModel = async (context: TuiContext): Promise<void> => {
  if (!context.client.query || !context.view().contract?.queries.includes('models')) {
    throw new Error('Model catalog is not advertised');
  }
  const page = await context.client.query({ ...context.target, name: 'models', limit: 100 });
  if (context.closed()) {
    return;
  }
  const items = page.items.flatMap(modelItem);
  if (items.length === 0) {
    throw new Error('No enabled models');
  }
  openModels(context, items, page.nextCursor !== undefined);
};

const openModels = (context: TuiContext, items: SelectItem[], truncated: boolean): void => {
  const list = new SelectList(items, 8, selectTheme);
  const overlay = context.screen.tui.showOverlay(list, { width: '90%', maxHeight: 10 });
  list.onCancel = () => overlay.hide();
  list.onSelect = ({ value }) => {
    overlay.hide();
    void sendEvent(context, { type: 'SET_MODEL', model: value }).catch((error: unknown) => {
      if (!context.closed()) {
        context.screen.message(errorText(error));
      }
    });
  };
  context.screen.message(`Select model: Up/Down, Enter, Escape${truncated ? ' (first 100)' : ''}`);
};
