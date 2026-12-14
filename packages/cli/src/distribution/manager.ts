import { parseArgs } from 'node:util';
import { activate, diagnose, update } from './maintenance.ts';
import { installArchive, linkCheckout } from './install.ts';
import { catalog, localArchive, remoteArchive } from './releases.ts';
import { installHome, Registry } from './registry.ts';
import { channel, channelOf, select, version } from './versions.ts';

const usage = {
  versions: '[--remote] [--channel dev|preview|release]',
  install: '<version|channel|archive.tgz> [--sha256 <hex>] or zf install --link <checkout>',
  use: '<version|channel|local>',
  update: '[--check]',
  rollback: '',
  uninstall: '<version|local>',
  doctor: '',
};
export const manages = (command: string | undefined): boolean =>
  command !== undefined && Object.hasOwn(usage, command);
const help = Object.entries(usage)
  .map(([name, args]) => `zf ${name} ${args}`)
  .join('\n');
const options = {
  json: { type: 'boolean' },
  remote: { type: 'boolean' },
  channel: { type: 'string' },
  check: { type: 'boolean' },
  link: { type: 'string' },
  sha256: { type: 'string' },
} as const;
const parse = (
  args: string[],
): ReturnType<typeof parseArgs<{ options: typeof options; allowPositionals: true }>> => {
  const parsed = parseArgs({ args: args.slice(1), options, allowPositionals: true });
  const [command = ''] = args;
  const allowed: Record<string, string[]> = {
    versions: ['remote', 'channel'],
    install: ['link', 'sha256'],
    update: ['check'],
  };
  const arity = ['install', 'use', 'uninstall'].includes(command) && !parsed.values.link ? 1 : 0;
  if (
    !manages(command) ||
    parsed.positionals.length !== arity ||
    Object.keys(parsed.values).some((key) => key !== 'json' && !allowed[command]?.includes(key))
  ) {
    throw new Error(help);
  }
  return parsed;
};
type Input = ReturnType<typeof parse>;
const list = async (registry: Registry, { values }: Input): Promise<unknown> => {
  const names = values.remote ? (await catalog()).map((item) => item.version) : registry.ids();
  const filter = channel.optional().parse(values.channel);
  const entries = names.map((id) => ({
    id,
    channel: id === 'local' ? 'dev' : channelOf(id),
    active: id === registry.state.active,
  }));
  return entries.filter((item) => !filter || item.channel === filter);
};

const install = async (
  registry: Registry,
  { values, positionals: [target = ''] }: Input,
): Promise<string> => {
  if (target.endsWith('.tgz')) {
    return installArchive(registry, localArchive(target, values.sha256));
  }
  if (values.sha256 !== undefined) {
    throw new Error('--sha256 requires a local archive');
  }
  if (values.link) {
    return linkCheckout(registry, values.link);
  }
  channel.or(version).parse(target);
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

const change = async (registry: Registry, command: string, input: Input): Promise<unknown> => {
  const [target = ''] = input.positionals;
  switch (command) {
    case 'install':
      return { installed: await install(registry, input) };
    case 'use':
      return activate(registry, registry.resolve(target));
    case 'rollback': {
      const previous = registry.state.previous;
      if (!previous) {
        throw new Error('No previous installation');
      }
      return activate(registry, previous);
    }
    case 'uninstall':
      registry.remove(target);
      return { removed: target };
    case 'update':
      return update(registry, false);
    default:
      throw new Error(help);
  }
};

export const manage = async (args: string[]): Promise<unknown> => {
  if (args.includes('--help')) {
    return help;
  }
  const input = parse(args);
  const [command = ''] = args;
  const home = installHome();

  if (command === 'versions') {
    return list(new Registry(home), input);
  }
  if (command === 'update' && input.values.check) {
    return update(new Registry(home), true);
  }
  if (command === 'doctor') {
    return diagnose(new Registry(home));
  }
  return Registry.change(home, async (r) => change(r, command, input));
};
