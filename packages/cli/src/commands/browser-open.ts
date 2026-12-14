import { spawn, type SpawnOptions } from 'node:child_process';

export type BrowserOpenResult =
  | { readonly status: 'opened' }
  | { readonly status: 'skipped'; readonly reason: string }
  | { readonly status: 'failed'; readonly reason: string };

export interface SpawnedProcess {
  readonly once: (event: 'spawn', listener: () => void) => unknown;
  readonly on: (event: 'error', listener: (error: Error) => void) => unknown;
  readonly unref: () => void;
}

export type SpawnProcess = (
  command: string,
  args: readonly string[],
  options: SpawnOptions,
) => SpawnedProcess;

export interface BrowserOpenOptions {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly spawnProcess?: SpawnProcess;
}

export type BrowserOpener = (
  url: string,
  options?: BrowserOpenOptions,
) => Promise<BrowserOpenResult>;

interface LauncherCommand {
  readonly command: string;
  readonly args: readonly string[];
}

const hasControlChar = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
};

const isLoopbackHttpUrl = (rawUrl: string): boolean => {
  if (hasControlChar(rawUrl)) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1' && parsed.port.length > 0;
  } catch {
    return false;
  }
};

const headlessReason = (
  platform: NodeJS.Platform,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined => {
  if (env['SSH_CONNECTION'] || env['SSH_CLIENT'] || env['SSH_TTY']) {
    return 'SSH session';
  }
  if (platform === 'linux' && !env['DISPLAY'] && !env['WAYLAND_DISPLAY']) {
    return 'no graphical display';
  }
  return undefined;
};

const browserCommand = (platform: NodeJS.Platform, url: string): LauncherCommand | undefined => {
  switch (platform) {
    case 'darwin':
      return { command: 'open', args: [url] };
    case 'linux':
      return { command: 'xdg-open', args: [url] };
    case 'win32':
      return { command: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] };
    default:
      return undefined;
  }
};

const waitForSpawn = (child: SpawnedProcess): Promise<BrowserOpenResult> =>
  new Promise((resolve) => {
    let settled = false;
    const finish = (result: BrowserOpenResult): void => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(result);
    };
    child.on('error', (error: Error) => {
      finish({ status: 'failed', reason: error.message });
    });
    child.once('spawn', () => {
      child.unref();
      finish({ status: 'opened' });
    });
  });

const launchSpec = (
  spec: LauncherCommand,
  spawnProcess: SpawnProcess,
): Promise<BrowserOpenResult> => {
  try {
    const child = spawnProcess(spec.command, [...spec.args], {
      stdio: 'ignore',
      shell: false,
      windowsHide: true,
    });
    return waitForSpawn(child);
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    return Promise.resolve({ status: 'failed', reason });
  }
};

/** Open a local loopback HTTP URL using fixed no-shell platform commands only. */
export const openBrowser: BrowserOpener = async (url, options = {}) => {
  if (!isLoopbackHttpUrl(url)) {
    return { status: 'failed', reason: 'Refused to open non-loopback URL' };
  }
  const platform = options.platform ?? process.platform;
  const skipped = headlessReason(platform, options.env ?? process.env);
  if (skipped !== undefined) {
    return { status: 'skipped', reason: skipped };
  }
  const spec = browserCommand(platform, url);
  if (spec === undefined) {
    return { status: 'skipped', reason: `unsupported platform ${platform}` };
  }
  return launchSpec(spec, options.spawnProcess ?? spawn);
};
