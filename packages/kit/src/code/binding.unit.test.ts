import { createActor, toPromise } from 'xstate';
import { expect, test } from 'vite-plus/test';
import { bindCodeCall, configureCodeCall } from './binding.ts';
import { CodeArchive } from './archive.ts';
import type { CodeCallOptions } from './types.ts';

test('a partial JavaScript configuration cannot drop the host archive or call limit', async () => {
  const archive = new CodeArchive();
  const host = configureCodeCall({ archive, maxCalls: 0 });
  const supplied: CodeCallOptions = Object.fromEntries([
    ['archive', undefined],
    ['maxCalls', undefined],
  ]);
  const logic = bindCodeCall(configureCodeCall(supplied), host);
  if (!logic) {
    throw Error('Missing binding');
  }
  const input = {
    toolCallId: 'one',
    name: 'codemode',
    arguments: { source: "return await api('tools')" },
  };
  const output = await toPromise(createActor(logic, { input }).start());
  expect(output.error).toContain('maxCalls');
  expect(archive.read(output.revision ?? '').files['scripts/001-script.ts']).toBe(
    input.arguments.source,
  );
});
