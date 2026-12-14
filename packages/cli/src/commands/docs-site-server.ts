import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ConfinedSiteStore, parseRequestPath, type ConfinedFileRead } from './docs-site-files.ts';

type ConfinedFileOk = Extract<ConfinedFileRead, { readonly kind: 'ok' }>;

const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
};

const writePlain = (
  res: ServerResponse,
  status: number,
  message: string,
  extraHeaders: Readonly<Record<string, string>> = {},
): void => {
  const body = Buffer.from(message, 'utf8');
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...extraHeaders,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': String(body.length),
  });
  res.end(body);
};

export class DocsSiteServer {
  readonly #store: ConfinedSiteStore;
  readonly #server: Server;
  #port: number | undefined;
  #closing: Promise<void> | undefined;

  public constructor(siteRoot: string) {
    this.#store = new ConfinedSiteStore(siteRoot);
    this.#server = createServer((req, res) => {
      void this.#handleRequest(req, res).catch(() => {
        if (!res.headersSent) {
          writePlain(res, 500, 'Internal Server Error');
        } else {
          res.destroy();
        }
      });
    });
  }

  public get port(): number {
    if (this.#port === undefined) {
      throw new Error('DocsSiteServer has not started');
    }
    return this.#port;
  }

  public get baseUrl(): string {
    return `http://127.0.0.1:${String(this.port)}`;
  }

  public async start(): Promise<string> {
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        this.#server.off('listening', onListening);
        reject(error);
      };
      const onListening = (): void => {
        this.#server.off('error', onError);
        resolve();
      };
      this.#server.once('error', onError);
      this.#server.once('listening', onListening);
      this.#server.listen(0, '127.0.0.1');
    });
    const address = this.#server.address();
    if (address === null || typeof address === 'string') {
      await this.close();
      throw new Error('Expected TCP loopback address for docs server');
    }
    this.#port = address.port;
    return this.baseUrl;
  }

  public close(): Promise<void> {
    if (this.#closing === undefined) {
      this.#closing = new Promise<void>((resolve) => {
        if (!this.#server.listening) {
          resolve();
          return;
        }
        this.#server.close(() => {
          resolve();
        });
        this.#server.closeAllConnections();
      });
    }
    return this.#closing;
  }

  async #handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = req.method ?? '';
    if (req.headers.host !== `127.0.0.1:${String(this.port)}`) {
      writePlain(res, 403, 'Forbidden');
      return;
    }
    if (method !== 'GET' && method !== 'HEAD') {
      writePlain(res, 405, 'Method Not Allowed', { Allow: 'GET, HEAD' });
      return;
    }
    await this.#serveRequestPath(res, req.url, method === 'GET');
  }

  async #serveRequestPath(
    res: ServerResponse,
    rawUrl: string | undefined,
    includeBody: boolean,
  ): Promise<void> {
    const parsed = parseRequestPath(rawUrl);
    if (!parsed.ok) {
      writePlain(res, parsed.status, parsed.status === 400 ? 'Bad Request' : 'Forbidden');
      return;
    }
    const file = await this.#store.readFirst(parsed.candidates, includeBody);
    if (file.kind === 'ok') {
      this.#writeFile(res, 200, file);
    } else if (file.kind === 'forbidden') {
      writePlain(res, 403, 'Forbidden');
    } else {
      await this.#writeNotFound(res, includeBody);
    }
  }

  #writeFile(res: ServerResponse, status: number, file: ConfinedFileOk): void {
    res.writeHead(status, {
      ...SECURITY_HEADERS,
      'Content-Type': file.contentType,
      'Content-Length': String(file.size),
    });
    res.end(file.body);
  }

  async #writeNotFound(res: ServerResponse, includeBody: boolean): Promise<void> {
    const page = await this.#store.readSegments(['404.html'], includeBody);
    if (page.kind === 'ok') {
      this.#writeFile(res, 404, page);
      return;
    }
    writePlain(res, 404, 'Not Found');
  }
}
