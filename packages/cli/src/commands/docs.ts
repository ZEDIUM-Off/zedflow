import { getDocsPath, getSkillsPath, readDoc } from '@zf/kit';
import type { ParsedCliArgs } from '../args/parser.ts';
import { openBrowser, type BrowserOpener } from './browser-open.ts';
import type { CliContext } from './context.ts';
import { resolveDocsRoute, resolveDocsSiteDir, type DocsRoute } from './docs-site-locator.ts';
import { DocsSiteServer } from './docs-site-server.ts';

const DOCS_SIGNALS = ['SIGINT', 'SIGTERM'] as const;

export interface DocsSignalTarget {
  readonly once: (signal: (typeof DOCS_SIGNALS)[number], listener: () => void) => unknown;
  readonly off: (signal: (typeof DOCS_SIGNALS)[number], listener: () => void) => unknown;
}

export interface DocsCommandOptions {
  readonly openBrowser?: BrowserOpener;
  readonly signalTarget?: DocsSignalTarget;
  readonly docsPath?: () => string;
  readonly readDoc?: (page?: string) => string;
  readonly platform?: NodeJS.Platform;
}

const buildTargetUrl = (baseUrl: string, route: DocsRoute): string => {
  const target = new URL(route.pathname, baseUrl);
  if (route.fragment.length > 0) {
    target.hash = route.fragment;
  }
  return target.href;
};

const waitForSignal = (
  target: DocsSignalTarget,
): { readonly promise: Promise<void>; readonly cleanup: () => void } => {
  let finish: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const onSignal = (): void => {
    finish?.();
  };
  for (const signal of DOCS_SIGNALS) {
    target.once(signal, onSignal);
  }
  const cleanup = (): void => {
    for (const signal of DOCS_SIGNALS) {
      target.off(signal, onSignal);
    }
  };
  return { promise, cleanup };
};

const assertOpenFlags = (page: string, json: boolean): void => {
  if (page === 'path') {
    throw new Error('zf docs path cannot be used with --open');
  }
  if (json) {
    throw new Error('zf docs --open cannot be used with --json');
  }
};

const validateDocsArgs = (parsed: ParsedCliArgs): string => {
  const { flags, subargs } = parsed;
  if (flags.connect !== undefined || flags.root !== undefined) {
    throw new Error('zf docs cannot be used with --connect or --root');
  }
  if (subargs.length > 1) {
    throw new Error('Usage: zf docs [path|<page.md>] [--open] [--json]');
  }
  const [page = 'index.md'] = subargs;
  if (flags.open) {
    assertOpenFlags(page, flags.json);
  }
  return page;
};

export class DocsCommand {
  readonly #openBrowser: BrowserOpener;
  readonly #signalTarget: DocsSignalTarget;
  readonly #docsPath: () => string;
  readonly #readDoc: (page?: string) => string;
  readonly #platform: NodeJS.Platform | undefined;

  public constructor(options: DocsCommandOptions = {}) {
    this.#openBrowser = options.openBrowser ?? openBrowser;
    this.#signalTarget = options.signalTarget ?? process;
    this.#docsPath = options.docsPath ?? getDocsPath;
    this.#readDoc = options.readDoc ?? readDoc;
    this.#platform = options.platform;
  }

  public async execute(ctx: CliContext, parsed: ParsedCliArgs): Promise<number> {
    const page = validateDocsArgs(parsed);
    if (parsed.flags.open) {
      return this.#openSite(ctx, page);
    }
    if (page === 'path') {
      const docs = this.#docsPath();
      ctx.presenter.data({ docs, skills: getSkillsPath() }, docs);
      return 0;
    }
    const markdown = this.#readDoc(page);
    ctx.presenter.data({ page, markdown }, markdown);
    return 0;
  }

  async #openSite(ctx: CliContext, page: string): Promise<number> {
    const { server, href } = await this.#startSite(page);
    const signal = waitForSignal(this.#signalTarget);
    try {
      ctx.presenter.text(`Documentation: ${href}\nPress Ctrl+C to stop.`);
      await Promise.race([this.#launchBrowser(ctx, href), signal.promise]);
      await signal.promise;
      return 0;
    } finally {
      signal.cleanup();
      await server.close();
    }
  }

  async #startSite(
    page: string,
  ): Promise<{ readonly server: DocsSiteServer; readonly href: string }> {
    const docsDir = this.#docsPath();
    const siteRoot = resolveDocsSiteDir(docsDir);
    const route = resolveDocsRoute(page, siteRoot, docsDir, this.#readDoc);
    const server = new DocsSiteServer(siteRoot);
    const baseUrl = await server.start();
    return { server, href: buildTargetUrl(baseUrl, route) };
  }

  async #launchBrowser(ctx: CliContext, href: string): Promise<void> {
    try {
      const result = await this.#openBrowser(href, {
        env: ctx.env,
        ...(this.#platform !== undefined ? { platform: this.#platform } : {}),
      });
      if (result.status === 'skipped') {
        ctx.presenter.text(`Browser launch skipped (${result.reason}); open the URL above.`);
      } else if (result.status === 'failed') {
        ctx.presenter.text(`Could not open browser (${result.reason}); open the URL above.`);
      }
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : String(error);
      ctx.presenter.text(`Could not open browser (${reason}); open the URL above.`);
    }
  }
}
