import { describe, expect, test } from 'vite-plus/test';
import {
  parseCostEntry,
  parseHeaderMap,
  parseModalityList,
  parseModelType,
} from './models-config-fields.ts';

describe('models-config-fields', () => {
  test('parses valid model types, headers, modalities, and cost entries', () => {
    const issues: string[] = [];
    const report = (path: string, message: string) => {
      issues.push(`${path}: ${message}`);
    };

    expect(parseModelType('chat', 'type', report)).toBe('chat');
    expect(parseModelType('image', 'type', report)).toBe('image');
    expect(parseModelType('classifier', 'type', report)).toBe('classifier');
    expect(parseHeaderMap({ 'x-test': '1' }, 'headers', report)).toEqual({ 'x-test': '1' });
    expect(parseModalityList(['text', 'image'], 'input', report)).toEqual(['text', 'image']);
    expect(
      parseCostEntry({ input: 1, output: 2, cacheRead: 0, cacheWrite: 0 }, 'cost', report),
    ).toEqual({ input: 1, output: 2, cacheRead: 0, cacheWrite: 0 });
    expect(issues).toEqual([]);
  });

  test('reports structured issues for invalid field shapes', () => {
    const paths: string[] = [];
    const report = (path: string) => {
      paths.push(path);
    };

    expect(parseModelType('audio', 'm.type', report)).toBeUndefined();
    expect(parseHeaderMap('bad', 'm.headers', report)).toBeUndefined();
    expect(parseModalityList(['video'], 'm.input', report)).toEqual([]);
    expect(
      parseCostEntry({ input: -1, output: 0, cacheRead: 0, cacheWrite: 0 }, 'm.cost', report),
    ).toBeUndefined();
    expect(paths).toEqual(['m.type', 'm.headers', 'm.input', 'm.cost']);
  });
});
