import { isAbsolute, resolve } from 'node:path';
import { installArchive, linkCheckout } from './install.ts';
import {
  activate,
  diagnose,
  update,
  type Activation,
  type Diagnosis,
  type UpdateResult,
} from './maintenance.ts';
import { installHome, Registry } from './registry.ts';
import { catalog, localArchive, remoteArchive } from './releases.ts';
import { channel, channelOf, select, version, type Channel } from './versions.ts';

export type InstallSource =
  | { readonly checkout: string }
  | { readonly archive: string; readonly sha256?: string }
  | { readonly release: string };

export interface InstalledVersion {
  readonly id: string;
  readonly channel: Channel;
  readonly active: boolean;
}

const install = async (registry: Registry, source: InstallSource): Promise<string> => {
  if ('checkout' in source) {
    return linkCheckout(registry, source.checkout);
  }
  if ('archive' in source) {
    return installArchive(registry, localArchive(source.archive, source.sha256));
  }
  const target = channel.or(version).parse(source.release);
  const entries = await catalog();
  const id = select(
    entries.map((entry) => entry.version),
    target,
  );
  if (registry.state.archives[id]) {
    throw new Error(`Already installed: ${id}. Run zf use ${id}.`);
  }
  return installArchive(registry, await remoteArchive(id, entries));
};

/** Each operation reads the latest selection. Only mutating operations take the registry lock. */
export class DistributionManager {
  public readonly home: string;

  public constructor(home = installHome()) {
    if (!isAbsolute(home)) {
      throw new Error('Use an absolute installation directory');
    }
    this.home = resolve(home);
  }

  public async versions(
    options: { readonly remote?: boolean; readonly channel?: Channel } = {},
  ): Promise<InstalledVersion[]> {
    const registry = new Registry(this.home);
    const names = options.remote ? (await catalog()).map((item) => item.version) : registry.ids();
    const entries = names.map((id): InstalledVersion => ({
      id,
      channel: id === 'local' ? 'dev' : channelOf(id),
      active: id === registry.state.active,
    }));
    return entries.filter((item) => !options.channel || item.channel === options.channel);
  }

  public install(source: InstallSource): Promise<string> {
    return Registry.change(this.home, (registry) => install(registry, source));
  }

  public use(target: string): Promise<Activation> {
    return Registry.change(this.home, async (registry) =>
      activate(registry, registry.resolve(target)),
    );
  }

  public rollback(): Promise<Activation> {
    return Registry.change(this.home, async (registry) => {
      const previous = registry.state.previous;
      if (!previous) {
        throw new Error('No previous installation');
      }
      return activate(registry, previous);
    });
  }

  public uninstall(id: string): Promise<void> {
    return Registry.change(this.home, async (registry) => registry.remove(id));
  }

  public update(options: { readonly check?: boolean } = {}): Promise<UpdateResult> {
    if (options.check) {
      return update(new Registry(this.home), true);
    }
    return Registry.change(this.home, (registry) => update(registry, false));
  }

  public doctor(): Diagnosis {
    return diagnose(new Registry(this.home));
  }
}
