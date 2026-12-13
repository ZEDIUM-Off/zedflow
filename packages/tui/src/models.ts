import type { SelectItem } from '@earendil-works/pi-tui';
import type { TuiContext } from './context.ts';
import { safeText, errorText } from './safe-text.ts';
import { inline } from './presentation.ts';
import { ModelPicker } from './picker.ts';
import { captureConnection, sendEvent } from './send.ts';
import { nextModelChoice } from './model-cycle.ts';

export const modelItem = (value: unknown): SelectItem[] => {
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
  return validModel(model);
};
const validModel = (model: string): SelectItem[] => {
  if (!/^[^/\s]+\/\S+$/u.test(model) || safeText(model) !== model) {
    return [];
  }
  return [{ value: model, label: safeText(model) }];
};

const rows = (items: readonly unknown[], current: string): SelectItem[] =>
  items.flatMap((value) => {
    const [item] = modelItem(value);
    if (!item) {
      return [];
    }
    const name = value && typeof value === 'object' && 'name' in value ? inline(value.name) : '';
    return [
      {
        ...item,
        label: `${item.value === current ? '✓ ' : ''}${item.label}`,
        description: name.slice(0, 120),
      },
    ];
  });

const catalog = (context: TuiContext): NonNullable<TuiContext['client']['query']> => {
  const query = context.client.query?.bind(context.client);
  if (!query || !context.view().contract?.queries.includes('models')) {
    throw new Error('Model catalog is not advertised');
  }
  return query;
};

const pages = async (
  context: TuiContext,
  current: string,
  receive: (items: SelectItem[], loading: boolean) => boolean,
): Promise<void> => {
  const query = catalog(context);
  const seen = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await query({
      ...context.target,
      name: 'models',
      limit: 500,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    if (context.closed() || !receive(rows(page.items, current), page.nextCursor !== undefined)) {
      return;
    }
    cursor = page.nextCursor;
    if (cursor !== undefined) {
      if (seen.has(cursor) || seen.size >= 15) {
        throw new Error('Model catalog pagination limit reached');
      }
      seen.add(cursor);
    }
  } while (cursor !== undefined);
};

export const selectModel = async (context: TuiContext, initial = ''): Promise<void> => {
  const { screen } = context;
  const selected = inline(context.view().data['model']);
  const picker = new ModelPicker({
    selected,
    initial,
    height: () => screen.tui.terminal.rows,
    cancel: () => screen.focus(),
    confirm: (model) => {
      screen.focus();
      void sendEvent(context, { type: 'SET_MODEL', model }).catch((error: unknown) => {
        if (!context.closed()) {
          screen.message(errorText(error));
        }
      });
    },
  });
  screen.focus(picker);
  try {
    await populate(context, picker, selected);
  } catch (error) {
    if (context.closed() || screen.dialog !== picker) {
      return;
    }
    screen.focus();
    throw error;
  }
};

const NO_MODELS_LOCAL = 'No available models. Run /login to authenticate a provider.';
const NO_MODELS_REMOTE = 'No available models. Run zf auth login <provider> --oauth on the host.';

const populate = async (
  context: TuiContext,
  picker: ModelPicker,
  selected: string,
): Promise<void> => {
  let count = 0;
  await pages(context, selected, (items, loading) => {
    if (context.screen.dialog !== picker) {
      return false;
    }
    count += items.length;
    if (!count && !loading) {
      throw new Error(context.auth ? NO_MODELS_LOCAL : NO_MODELS_REMOTE);
    }
    picker.append(items, loading);
    context.screen.tui.requestRender();
    return true;
  });
};

export const cycleModel = async (context: TuiContext, direction: number): Promise<void> => {
  const model = inline(context.view().data['model']);
  const current = captureConnection(context);
  const items: string[] = [];
  await pages(context, model, (page) => {
    items.push(...page.map((item) => item.value));
    return current();
  });
  if (!current() || context.view().data['model'] !== model) {
    return;
  }
  const next = nextModelChoice(items, model, direction);
  if (next !== undefined && next !== model) {
    await sendEvent(context, { type: 'SET_MODEL', model: next });
    return;
  }
  context.screen.message(
    items.length === 0
      ? context.auth
        ? NO_MODELS_LOCAL
        : NO_MODELS_REMOTE
      : 'No other available models',
  );
};
