import { parseArgs } from 'node:util';
import { DistributionManager, type InstallSource } from './manager.ts';
import { channel } from './versions.ts';
export { display } from './display.ts';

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
const source = ({ values, positionals: [target = ''] }: Input): InstallSource => {
  if (target.endsWith('.tgz')) {
    return values.sha256 === undefined
      ? { archive: target }
      : { archive: target, sha256: values.sha256 };
  }
  if (values.sha256 !== undefined) {
    throw new Error('--sha256 requires a local archive');
  }
  return values.link ? { checkout: values.link } : { release: target };
};

export const manage = async (args: string[]): Promise<unknown> => {
  if (args.includes('--help')) {
    return help;
  }
  const input = parse(args);
  const manager = new DistributionManager();
  if (args[0] === 'versions') {
    return manager.versions(filters(input));
  }
  if (args[0] === 'doctor') {
    return manager.doctor();
  }
  return change(manager, args[0], input);
};

const filters = ({ values }: Input): Parameters<DistributionManager['versions']>[0] => ({
  remote: values.remote ?? false,
  ...(values.channel !== undefined ? { channel: channel.parse(values.channel) } : {}),
});

const change = async (
  manager: DistributionManager,
  command: string | undefined,
  input: Input,
): Promise<unknown> => {
  const target = input.positionals[0] ?? '';
  switch (command) {
    case 'install':
      return { installed: await manager.install(source(input)) };
    case 'use':
      return manager.use(target);
    case 'rollback':
      return manager.rollback();
    case 'update':
      return manager.update({ check: input.values.check ?? false });
    case 'uninstall':
      await manager.uninstall(target);
      return { removed: target };
    default:
      throw new Error(help);
  }
};
