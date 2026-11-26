import { describe, expect, test } from 'vite-plus/test';
import { ScriptedImageCaller } from './scripted-image-caller.ts';

describe('ScriptedImageCaller', () => {
  test('returns scripted image results, records calls, and rejects when exhausted or aborted', async () => {
    const caller = new ScriptedImageCaller([
      { text: 'chart', images: [{ mimeType: 'image/png', data: 'AQID' }] },
    ]).enqueue(() => ({ text: 'second' }));

    const first = await caller.call({ modelRef: 'fake/img', prompt: 'Describe' });
    expect(first.text).toBe('chart');
    expect(first.images).toHaveLength(1);

    const controller = new AbortController();
    controller.abort();
    await expect(
      caller.call({ modelRef: 'fake/img', prompt: 'Aborted' }, { signal: controller.signal }),
    ).rejects.toThrow(/aborted/i);

    const second = await caller.call({ modelRef: 'fake/img', prompt: 'Next' });
    expect(second.text).toBe('second');
    expect(caller.calls).toHaveLength(2);
    await expect(caller.call({ modelRef: 'fake/img', prompt: 'Extra' })).rejects.toThrow(
      /exhausted/,
    );
  });
});
