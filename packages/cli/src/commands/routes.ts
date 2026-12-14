import type { CliFlags, ParsedCliArgs } from '../args/parser.ts';
import { ClientCommand } from './interact.ts';
import type { CommandHandler } from './registry.ts';
import { ServeCommand } from './listen.ts';

const interactions = new Set(['read', 'send', 'check', 'query']);
const assertRemote = (flags: CliFlags): void => {
  if (!flags.connect || flags.socket !== undefined || flags.zcp) {
    throw new Error('Expected only --connect <socket>');
  }
  const local = [
    flags.dir,
    flags.model,
    flags.tools,
    flags.config,
    flags.thinking,
    flags.restartLimit,
    flags.allowStart,
    flags.allowControl,
    flags.structure,
  ];
  const hasLocalOption =
    local.some((value) => value !== undefined) ||
    [flags.sets.length > 0, flags.ephemeral, flags.trace, flags.open].some(Boolean);
  if (hasLocalOption) {
    throw new Error('Remote requests cannot configure a local runtime');
  }
};

const isClientRequest = ({ command, flags, subargs }: ParsedCliArgs): boolean => {
  if (flags.root !== undefined) {
    return true;
  }
  if (command === 'machines') {
    return subargs[0] === 'info';
  }
  return command === 'runs' && interactions.has(subargs[0] ?? '');
};

const validateAttachment = ({ command, flags, subargs }: ParsedCliArgs): void => {
  if (flags.attach === undefined) {
    return;
  }
  if (
    command !== 'tui' ||
    !flags.attach ||
    subargs.length ||
    [flags.resume, flags.input, flags.prompt, flags.event].some((value) => value !== undefined)
  ) {
    throw new Error('Use zf tui --attach <runId> without launch options');
  }
};

/** Select the transport before resolving any project code or credentials. */
export const routeClient = (parsed: ParsedCliArgs): CommandHandler | undefined => {
  validateAttachment(parsed);
  const { command, flags } = parsed;
  if (command === 'docs') {
    assertDocsRoute(flags);
    return undefined;
  }
  if (flags.connect !== undefined) {
    assertRemote(flags);
    return new ClientCommand();
  }
  if (flags.zcp && command === 'run') {
    return new ServeCommand();
  }
  return routeLocalCommand(parsed);
};

const routeLocalCommand = (parsed: ParsedCliArgs): CommandHandler | undefined => {
  if (parsed.command === 'serve' || parsed.command === 'serv') {
    return undefined;
  }
  assertLocal(parsed.flags);
  return isClientRequest(parsed) ? new ClientCommand() : undefined;
};

const assertDocsRoute = (flags: CliFlags): void => {
  assertLocal(flags);
  if (flags.connect !== undefined || flags.root !== undefined) {
    throw new Error('zf docs cannot be used with --connect or --root');
  }
};

const assertLocal = (flags: CliFlags): void => {
  if (flags.socket !== undefined || flags.zcp || flags.allowStart || flags.allowControl) {
    throw new Error('Use zf serve or zf run <machine> --zcp');
  }
};
export { ClientCommand, ServeCommand };
