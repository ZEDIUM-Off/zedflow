import { dirname } from 'node:path';
import { getDocsPath } from '@zf/kit';
import { PROTOCOL_VERSION } from '@zf/server';
import type { CliPresenter } from '../output/presenter.ts';
import { describeDistribution } from '@zf/distribution';
import { display, manage, manages } from '@zf/distribution/cli';

const showVersion = (args: readonly string[], presenter: CliPresenter): number => {
  if (args.slice(1).some((arg) => !['--packages', '--json'].includes(arg))) {
    throw new Error('Usage: zf version [--packages] [--json]');
  }
  const info = describeDistribution(dirname(getDocsPath()), PROTOCOL_VERSION, true);
  const installation =
    process.env['ZF_ACTIVE_INSTALLATION'] ?? (info.channel === 'dev' ? 'source' : 'archive');
  const title = `Zedflow ${info.version}`;
  const lines = [
    title,
    `Channel: ${info.channel}`,
    `Commit: ${info.commit ?? 'unknown'}`,
    `Installation: ${installation}`,
    `Runtime: Node.js ${process.versions.node}`,
    `Platform: ${process.platform}-${process.arch}`,
    `ZCP: ${info.protocols.zcp}`,
  ];
  if (args.includes('--packages')) {
    lines.push(...Object.entries(info.packages).map(([name, value]) => `${name}: ${value}`));
  }
  const platform = { node: process.versions.node, platform: process.platform, arch: process.arch };
  presenter.data(
    { ...info, installation, ...platform },
    args[0] === '--version' ? title : lines.join('\n'),
  );
  return 0;
};

export const distributionCommand = async (
  args: readonly string[],
  presenter: CliPresenter,
): Promise<number | undefined> => {
  if (args[0] === 'version' || args[0] === '--version') {
    return showVersion(args, presenter);
  }
  if (!manages(args[0])) {
    return undefined;
  }
  const result = await manage([...args]);
  presenter.data(result, display(result));
  return 0;
};
