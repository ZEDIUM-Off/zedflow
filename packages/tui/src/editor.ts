import { CustomEditor, getSelectListTheme } from './pi-components.ts';
import {
  CombinedAutocompleteProvider,
  Editor,
  KeybindingsManager,
  TUI_KEYBINDINGS,
  type TUI,
  type AutocompleteProvider,
} from '@earendil-works/pi-tui';
import { editorTheme } from './theme.ts';
import { levels } from './presentation.ts';

// Pi only exports the type of its file-backed manager. CustomEditor consumes matches() from pi-tui.
export const bindings = new KeybindingsManager({
  ...TUI_KEYBINDINGS,
  'app.interrupt': { defaultKeys: 'escape' },
  'app.exit': { defaultKeys: 'ctrl+d' },
  'app.thinking.cycle': { defaultKeys: 'shift+tab' },
  'app.model.select': { defaultKeys: 'ctrl+l' },
  'app.model.cycleForward': { defaultKeys: 'ctrl+p' },
  'app.model.cycleBackward': { defaultKeys: 'shift+ctrl+p' },
  'app.tools.expand': { defaultKeys: 'ctrl+o' },
  'app.message.copy': { defaultKeys: 'ctrl+x' },
  'app.message.followUp': { defaultKeys: 'alt+enter' },
  'app.message.dequeue': { defaultKeys: 'alt+up' },
});

export const commands = {
  model: '<provider/model> — Select model',
  login: '[provider] — Sign in with an OAuth provider',
  thinking: '<level> — Set thinking level',
  panel: '<id> — Open a local extension panel',
  inspect: 'Show or hide machine activity',
  state: 'Show the current state',
  usage: 'Show turn, token and cost totals',
  workspace: 'Show recent CodeCall activity',
  cancel: 'Interrupt the current turn',
  reset: 'Clear the conversation with /reset confirm',
  steer: '<text> — Guide the running agent',
  prompt: '<text> — Start a turn',
  query: '<name> — Read a public page',
  event: '<JSON> — Send an event',
  help: 'Show commands and keyboard shortcuts',
  quit: 'Detach from this run',
};

const slashProvider = (): AutocompleteProvider => {
  const provider = new CombinedAutocompleteProvider(
    Object.entries(commands).map(([name, description]) => ({ name, description })),
    '',
    null,
  );
  return {
    triggerCharacters: ['/'],
    // Never let an attached host cause file completion against the client's working directory.
    getSuggestions: (lines, row, col, options) =>
      /^\/[a-z-]*$/u.test(lines[row]?.slice(0, col) ?? '')
        ? provider.getSuggestions(lines, row, col, { signal: options.signal })
        : Promise.resolve(null),
    applyCompletion: provider.applyCompletion.bind(provider),
  };
};

export const createEditor = (ui: TUI): CustomEditor => {
  const selectList = getSelectListTheme();
  const editor = new CustomEditor(
    ui,
    { borderColor: selectList.description, selectList },
    bindings as ConstructorParameters<typeof CustomEditor>[2],
    { paddingX: 0, autocompleteMaxVisible: 5 },
  );
  editor.setAutocompleteProvider(slashProvider());
  return editor;
};

// The Pi theme's thinking-border accessor isn't part of the public entry point.
export const border =
  (level: (typeof levels)[number]) =>
  (line: string): string => {
    const colors = [244, 67, 68, 98, 170, 205];
    return `\u001b[38;5;${colors[levels.indexOf(level)]}m${line}\u001b[39m`;
  };

export const genericEditor = (ui: TUI): Editor => new Editor(ui, editorTheme, { paddingX: 0 });
