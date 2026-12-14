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

const writeEmpty = (
  res: ServerResponse,
  status: number,
  extraHeaders: Readonly<Record<string, string>> = {},
): void => {
  res.writeHead(status, { ...SECURITY_HEADERS, ...extraHeaders });
  res.end();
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
      this.#writeErrorStatus(res, 403, method !== 'HEAD');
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
      this.#writeErrorStatus(res, parsed.status, includeBody);
      return;
    }
    const file = await this.#store.readFirst(parsed.candidates, includeBody);
    if (file.kind === 'ok') {
      this.#writeFile(res, 200, file);
    } else if (file.kind === 'forbidden') {
      this.#writeErrorStatus(res, 403, includeBody);
    } else {
      await this.#writeNotFound(res, includeBody);
    }
  }

  #writeErrorStatus(res: ServerResponse, status: 400 | 403, includeBody: boolean): void {
    const message = status === 400 ? 'Bad Request' : 'Forbidden';
    if (includeBody) {
      writePlain(res, status, message);
      return;
    }
    writeEmpty(res, status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(message)),
    });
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
    if (includeBody) {
      writePlain(res, 404, 'Not Found');
      return;
    }
    writeEmpty(res, 404, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Length': String(Buffer.byteLength('Not Found')),
    });
  }
}
