import { createHash } from 'node:crypto';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { assets, catalog, remoteArchive, verify } from './releases.ts';

const bytes = Buffer.from('test');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const release = (v: string, prerelease = false) => ({
  tag_name: `v${v}`,
  draft: false,
  prerelease,
  assets: [{ name: `zedflow-${v}.tgz`, digest: `sha256:${sha256}` }],
});
afterEach(() => {
  vi.unstubAllGlobals();
});
test('ignores historical tags, drafts, mismatched channels and incomplete releases', () => {
  expect(
    assets([
      release('0.4.0-rc.1', true),
      release('0.3.0'),
      release('0.5.0', true),
      release('0.6.0-beta.1'),
      { ...release('0.7.0'), draft: true },
      release('codecall'),
      { ...release('0.2.0'), assets: [] },
    ]),
  ).toEqual([
    { version: '0.4.0-rc.1', sha256 },
    { version: '0.3.0', sha256 },
  ]);
  expect(assets([{ ...release('0.3.0'), assets: [{ name: 'zedflow-0.3.0.tgz' }] }])).toEqual([]);
  expect(() => verify(Buffer.from('changed'), sha256)).toThrow('checksum');
});
test('retrieves a pinned official asset across pages without following untrusted link URLs', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json([release('0.4.0-rc.1', true)], {
        headers: { link: '<https://example.invalid>; rel="next"' },
      }),
    )
    .mockResolvedValueOnce(Response.json([release('0.3.0')]))
    .mockResolvedValueOnce(new Response('test'));
  vi.stubGlobal('fetch', request);
  const archive = await remoteArchive('release', await catalog());
  expect(archive).toEqual({ sha256, bytes, expected: '0.3.0' });
  expect(request).toHaveBeenNthCalledWith(
    2,
    expect.stringContaining('api.github.com/repos/ZEDIUM-Off/zedflow/releases?per_page=100&page=2'),
    expect.anything(),
  );
  expect(request).toHaveBeenLastCalledWith(
    'https://github.com/ZEDIUM-Off/zedflow/releases/download/v0.3.0/zedflow-0.3.0.tgz',
    expect.anything(),
  );
});
