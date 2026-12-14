import { request as httpRequest } from 'node:http';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vite-plus/test';
import { DocsSiteServer } from './docs-site-server.ts';

const tempDirs: string[] = [];
const activeServers: DocsSiteServer[] = [];

const rawHttp = (
  port: number,
  method: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<{
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}> =>
  new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });

const createSite = async () => {
  await mkdir(join(process.cwd(), '.artifacts/tmp'), { recursive: true });
  const root = await mkdtemp(join(process.cwd(), '.artifacts/tmp', 'zf-site-server-'));
  tempDirs.push(root);
  const site = join(root, 'site');
  const outside = join(root, 'outside');
  await mkdir(join(site, 'assets', 'chunks'), { recursive: true });
  await mkdir(join(site, 'domains', 'clients'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(site, 'index.html'), '<h1>Home</h1>');
  await writeFile(join(site, '404.html'), '<h1>Custom 404</h1>');
  await writeFile(join(site, 'brand.css'), 'body{color:#111}');
  await writeFile(join(site, 'domains', 'clients', 'hosting.html'), '<h1>Hosting</h1>');
  await writeFile(
    join(site, 'assets', 'chunks', '@localSearchIndexroot.a1.js'),
    'export const s=1;',
  );
  await writeFile(join(site, 'assets', 'font.woff2'), Buffer.from([0x77, 0x4f, 0x46, 0x32]));
  await writeFile(join(outside, 'secret.txt'), 'OUTSIDE_SECRET');
  await symlink(join(outside, 'secret.txt'), join(site, 'escape.html'));
  return { root, site };
};

afterEach(async () => {
  while (activeServers.length > 0) {
    const server = activeServers.pop();
    if (server !== undefined) {
      await server.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe('DocsSiteServer', () => {
  test('serves confined GET/HEAD site assets with exact MIME types and releases port on close', async () => {
    const { site } = await createSite();
    const server = new DocsSiteServer(site);
    activeServers.push(server);
    const baseUrl = await server.start();
    expect(baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const home = await rawHttp(server.port, 'GET', '/');
    expect(home.status).toBe(200);
    expect(home.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(home.headers['x-content-type-options']).toBe('nosniff');
    expect(home.body).toBe('<h1>Home</h1>');

    const headCss = await rawHttp(server.port, 'HEAD', '/brand.css');
    expect(headCss.status).toBe(200);
    expect(headCss.headers['content-type']).toBe('text/css; charset=utf-8');
    expect(headCss.headers['content-length']).toBe(String(Buffer.byteLength('body{color:#111}')));
    expect(headCss.body).toBe('');

    const search = await rawHttp(server.port, 'GET', '/assets/chunks/@localSearchIndexroot.a1.js');
    expect(search.status).toBe(200);
    expect(search.headers['content-type']).toBe('text/javascript; charset=utf-8');

    const font = await rawHttp(server.port, 'GET', '/assets/font.woff2');
    expect(font.status).toBe(200);
    expect(font.headers['content-type']).toBe('font/woff2');

    const cleanUrl = await rawHttp(server.port, 'GET', '/domains/clients/hosting');
    expect(cleanUrl.status).toBe(200);
    expect(cleanUrl.body).toBe('<h1>Hosting</h1>');

    const port = server.port;
    await server.close();
    await expect(
      new Promise<void>((resolve, reject) => {
        const socket = createConnection({ host: '127.0.0.1', port }, () => {
          socket.destroy();
          resolve();
        });
        socket.on('error', reject);
      }),
    ).rejects.toThrow();
  });

  test('enforces Host header, GET/HEAD methods, traversal/symlink confinement, and 404 fallback', async () => {
    const { site } = await createSite();
    const server = new DocsSiteServer(site);
    activeServers.push(server);
    await server.start();

    expect((await rawHttp(server.port, 'GET', '/', { Host: 'evil.example' })).status).toBe(403);
    expect(
      (await rawHttp(server.port, 'GET', '/', { Host: `localhost:${String(server.port)}` })).status,
    ).toBe(403);

    const post = await rawHttp(server.port, 'POST', '/');
    expect(post.status).toBe(405);
    expect(post.headers['allow']).toBe('GET, HEAD');

    expect((await rawHttp(server.port, 'GET', '/%2e%2e/outside/secret.txt')).status).toBe(403);
    expect((await rawHttp(server.port, 'GET', '/escape.html')).status).toBe(403);
    expect((await rawHttp(server.port, 'GET', '/%E0%A4%A')).status).toBe(400);

    const headForbidden = await rawHttp(server.port, 'HEAD', '/', { Host: 'evil.example' });
    expect(headForbidden.status).toBe(403);
    expect(headForbidden.headers['content-length']).toBe(String(Buffer.byteLength('Forbidden')));
    expect(headForbidden.body).toBe('');

    const missing = await rawHttp(server.port, 'GET', '/domains');
    expect(missing.status).toBe(404);
    expect(missing.body).toBe('<h1>Custom 404</h1>');

    const headMissing = await rawHttp(server.port, 'HEAD', '/domains');
    expect(headMissing.status).toBe(404);
    expect(headMissing.headers['content-length']).toBe(
      String(Buffer.byteLength('<h1>Custom 404</h1>')),
    );
    expect(headMissing.body).toBe('');
  });
});
