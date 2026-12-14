import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { ConfinedSiteStore, mimeTypeFor, parseRequestPath } from './docs-site-files.ts';

const tempDirs: string[] = [];

const createFixture = async () => {
  await mkdir(join(process.cwd(), '.artifacts/tmp'), { recursive: true });
  const root = await mkdtemp(join(process.cwd(), '.artifacts/tmp', 'zf-site-files-'));
  tempDirs.push(root);
  const site = join(root, 'site');
  const outside = join(root, 'outside');
  await mkdir(join(site, 'assets', 'chunks'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(site, 'index.html'), '<h1>Index</h1>');
  await writeFile(
    join(site, 'assets', 'chunks', '@localSearchIndexroot.abc.js'),
    'export default 1;',
  );
  await writeFile(join(outside, 'secret.txt'), 'TOP_SECRET');
  await symlink(join(outside, 'secret.txt'), join(site, 'escape.html'));
  await symlink(outside, join(site, 'escape-dir'));
  return { root, site, outside };
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('docs-site-files', () => {
  test('maps web, search chunk, and font extensions to exact MIME types', () => {
    expect(mimeTypeFor('index.html')).toBe('text/html; charset=utf-8');
    expect(mimeTypeFor('@localSearchIndexroot.abc.js')).toBe('text/javascript; charset=utf-8');
    expect(mimeTypeFor('brand.css')).toBe('text/css; charset=utf-8');
    expect(mimeTypeFor('inter-roman-latin.woff2')).toBe('font/woff2');
    expect(mimeTypeFor('hashmap.json')).toBe('application/json; charset=utf-8');
    expect(mimeTypeFor('unknown.bin')).toBe('application/octet-stream');
    expect(mimeTypeFor('constructor')).toBe('application/octet-stream');
  });

  test('parses valid static routes and rejects traversal, dotfiles, and malformed URIs', () => {
    expect(parseRequestPath('/')).toEqual({ ok: true, candidates: [['index.html']] });
    expect(parseRequestPath('/domains/clients/hosting.html?v=1')).toEqual({
      ok: true,
      candidates: [['domains', 'clients', 'hosting.html']],
    });
    expect(parseRequestPath('/domains/clients/hosting')).toEqual({
      ok: true,
      candidates: [
        ['domains', 'clients', 'hosting'],
        ['domains', 'clients', 'hosting.html'],
        ['domains', 'clients', 'hosting', 'index.html'],
      ],
    });
    expect(parseRequestPath('/assets/chunks/@localSearchIndexroot.abc.js')).toEqual({
      ok: true,
      candidates: [['assets', 'chunks', '@localSearchIndexroot.abc.js']],
    });
    expect(parseRequestPath('/%E0%A4%A')).toEqual({ ok: false, status: 400 });
    expect(parseRequestPath('/a%00b.html')).toEqual({ ok: false, status: 400 });
    expect(parseRequestPath('/a%5cb.html')).toEqual({ ok: false, status: 400 });
    expect(parseRequestPath('//etc/passwd')).toEqual({ ok: false, status: 400 });
    expect(parseRequestPath('/%2e%2e/package.json')).toEqual({ ok: false, status: 403 });
    expect(parseRequestPath('/.env')).toEqual({ ok: false, status: 403 });
  });

  test('reads regular site files and forbids symlink roots, symlink escapes, and directory listings', async () => {
    const { root, site } = await createFixture();
    const linkedSite = join(root, 'linked-site');
    await symlink(site, linkedSite);
    expect(() => new ConfinedSiteStore(linkedSite)).toThrow('regular directory');

    const store = new ConfinedSiteStore(site);
    expect(await store.hasFile(['index.html'])).toBe(true);
    expect(await store.hasFile(['escape.html'])).toBe(false);

    const html = await store.readSegments(['index.html'], true);
    expect(html).toMatchObject({ kind: 'ok', contentType: 'text/html; charset=utf-8' });
    if (html.kind === 'ok') {
      expect(html.body?.toString('utf8')).toBe('<h1>Index</h1>');
    }

    const headOnly = await store.readSegments(
      ['assets', 'chunks', '@localSearchIndexroot.abc.js'],
      false,
    );
    expect(headOnly).toEqual({
      kind: 'ok',
      contentType: 'text/javascript; charset=utf-8',
      size: Buffer.byteLength('export default 1;'),
      body: undefined,
    });

    expect(await store.readSegments(['escape.html'], true)).toEqual({ kind: 'forbidden' });
    expect(await store.readSegments(['escape-dir', 'secret.txt'], true)).toEqual({
      kind: 'forbidden',
    });
    expect(await store.readSegments(['assets'], true)).toEqual({ kind: 'missing' });
    expect(await store.readSegments(['absent.html'], true)).toEqual({ kind: 'missing' });
  });
});
