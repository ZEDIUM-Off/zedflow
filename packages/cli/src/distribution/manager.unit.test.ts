import { expect, test } from 'vite-plus/test';
import { manage, manages } from './manager.ts';

test('rejects accidental writes and unknown management options', async () => {
  expect(manages('toString')).toBe(false);
  expect(manages('update')).toBe(true);
  for (const args of [
    ['use'],
    ['install', 'release', 'preview'],
    ['uninstall', '--remote', '0.3.0'],
    ['update', '0.3.0'],
    ['rollback', '--check'],
  ]) {
    await expect(manage(args)).rejects.toThrow('zf versions');
  }
  await expect(manage(['versions', '--help'])).resolves.toContain('zf rollback');
});
