import { describe, expect, it } from 'vite-plus/test';
import { parseEvent } from './send.ts';

describe('parseEvent generic typed JSON entry', () => {
  it('retains the typed event payload without inventing machine-specific schema validation', () => {
    expect(parseEvent('{"type":"APPEND","entry":{"text":"hello","tags":["one"]}}')).toEqual({
      type: 'APPEND',
      entry: { text: 'hello', tags: ['one'] },
    });
  });

  it('rejects invalid JSON and values without a nonempty string event type', () => {
    for (const text of [
      'not json',
      'null',
      '[]',
      '1',
      '"PROMPT"',
      '{}',
      '{"type":1}',
      '{"type":""}',
    ]) {
      expect(() => parseEvent(text)).toThrow();
    }
  });

  it('treats remote-looking names and prototype keys as inert data, never executable extensions', () => {
    const event = parseEvent(
      '{"type":"CUSTOM","__proto__":{"polluted":true},"extension":"/tmp/untrusted.js"}',
    );
    expect(Object.getPrototypeOf(event)).toBe(Object.prototype);
    expect(Object.hasOwn(event, '__proto__')).toBe(true);
    expect(event['extension']).toBe('/tmp/untrusted.js');
    expect(Object.hasOwn(Object.prototype, 'polluted')).toBe(false);
  });
});
