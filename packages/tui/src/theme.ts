import type { EditorTheme, SelectListTheme } from '@earendil-works/pi-tui';

const plain = (text: string): string => text;
const bold = (text: string): string => `\u001b[1m${text}\u001b[22m`;

export const selectTheme: SelectListTheme = {
  selectedPrefix: plain,
  selectedText: bold,
  description: plain,
  scrollInfo: plain,
  noMatch: plain,
};

export const editorTheme: EditorTheme = { borderColor: plain, selectList: selectTheme };
