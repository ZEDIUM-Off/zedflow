import { test, expect, vi } from 'vite-plus/test';
import { ModelPicker } from './picker.ts';
import { prepareTheme } from './presentation.ts';

prepareTheme();
const item = (value: string) => ({ value, label: value });
const menu = () => {
  const confirm = vi.fn();
  const cancel = vi.fn();
  const picker = new ModelPicker({
    selected: 'b/current',
    initial: '',
    height: () => 24,
    confirm,
    cancel,
  });
  picker.append([item('a/first'), item('a/other')], true);
  return { picker, confirm, cancel };
};

test('preselects the current model even on later pages', () => {
  const { picker, confirm } = menu();
  picker.append([item('b/current')], false);
  picker.handleInput('\r');
  expect(confirm).toHaveBeenCalledWith('b/current');
});

test('preserves a manual selection when a page arrives', () => {
  const { picker, confirm } = menu();
  picker.handleInput('\u001b[B');
  picker.append([item('b/current')], false);
  picker.handleInput('\r');
  expect(confirm).toHaveBeenCalledWith('a/other');
});

test('matches display name, provider and opaque model identifier across pages', () => {
  const { picker, confirm } = menu();
  picker.handleInput('astra');
  picker.append([{ ...item('b/vendor/id'), description: 'Astra' }], false);
  picker.handleInput('\r');
  expect(confirm).toHaveBeenCalledWith('b/vendor/id');
});

test('does not select a hidden item on empty search results', () => {
  const { picker, confirm, cancel } = menu();
  picker.handleInput('no matches');
  expect(picker.render(70).join(' ')).toContain('No matching models');
  picker.handleInput('\r');
  picker.handleInput('\u001b');
  expect(confirm).not.toHaveBeenCalled();
  expect(cancel).toHaveBeenCalledOnce();
});
