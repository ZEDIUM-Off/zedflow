export interface CliFlags {
  readonly cwd?: string;
  readonly globalDir?: string;
  readonly json: boolean;
  readonly help: boolean;
  readonly sets: readonly string[];
  readonly resume?: string;
  readonly dir?: string;
  readonly ephemeral: boolean;
  readonly trace: boolean;
  readonly prompt?: string;
  readonly event?: string;
  readonly config?: string;
  readonly model?: string;
  readonly thinking?: string;
  readonly tools?: string;
  readonly format?: string;
  readonly template?: string;
  readonly scope?: string;
  readonly key?: string;
  readonly provider?: string;
  readonly maxStates?: number;
  readonly requestId?: string;
  readonly restartLimit?: number;
  readonly machine?: string;
  readonly profile?: string;
  readonly status?: string;
  readonly kind?: string;
  readonly oauth: boolean;
  readonly local: boolean;
  readonly limit?: number;
}

export interface ParsedCliArgs {
  readonly command: string | undefined;
  readonly subargs: readonly string[];
  readonly positionals: readonly string[];
  readonly flags: CliFlags;
}

type StringFlagKey =
  | 'cwd'
  | 'globalDir'
  | 'resume'
  | 'dir'
  | 'prompt'
  | 'event'
  | 'config'
  | 'model'
  | 'thinking'
  | 'tools'
  | 'format'
  | 'template'
  | 'scope'
  | 'key'
  | 'provider'
  | 'requestId'
  | 'machine'
  | 'profile'
  | 'status'
  | 'kind';

type BooleanFlagKey = 'json' | 'help' | 'ephemeral' | 'trace' | 'oauth' | 'local';

type IntFlagKey = 'maxStates' | 'restartLimit' | 'limit';

const STRING_FLAG_MAP: Readonly<Record<string, StringFlagKey>> = {
  '--cwd': 'cwd',
  '--global-dir': 'globalDir',
  '--resume': 'resume',
  '--dir': 'dir',
  '--prompt': 'prompt',
  '--event': 'event',
  '--config': 'config',
  '--model': 'model',
  '--thinking': 'thinking',
  '--tools': 'tools',
  '--format': 'format',
  '--template': 'template',
  '--scope': 'scope',
  '--key': 'key',
  '--provider': 'provider',
  '--request-id': 'requestId',
  '--machine': 'machine',
  '--profile': 'profile',
  '--status': 'status',
  '--kind': 'kind',
};

const BOOLEAN_FLAG_MAP: Readonly<Record<string, BooleanFlagKey>> = {
  '--json': 'json',
  '--help': 'help',
  '-h': 'help',
  '--ephemeral': 'ephemeral',
  '--trace': 'trace',
  '--oauth': 'oauth',
  '--local': 'local',
  '-l': 'local',
};

const INT_FLAG_MAP: Readonly<Record<string, IntFlagKey>> = {
  '--max-states': 'maxStates',
  '--restart-limit': 'restartLimit',
  '--limit': 'limit',
};

type MutableFlags = {
  -readonly [K in keyof CliFlags]: K extends 'sets' ? string[] : CliFlags[K];
};

interface TokenSlice {
  readonly flag: string;
  readonly inlineValue: string | undefined;
}

const splitFlagToken = (token: string): TokenSlice => {
  const eq = token.indexOf('=');
  if (eq <= 0) {
    return { flag: token, inlineValue: undefined };
  }
  return { flag: token.slice(0, eq), inlineValue: token.slice(eq + 1) };
};

const parsePositiveInt = (raw: string, flag: string): number => {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Invalid value "${raw}" for ${flag}: expected a positive integer`);
  }
  return parsed;
};

const readFlagValue = (
  argv: readonly string[],
  index: number,
  slice: TokenSlice,
): { readonly value: string; readonly nextIndex: number } => {
  if (slice.inlineValue !== undefined) {
    return { value: slice.inlineValue, nextIndex: index };
  }
  const next = argv[index + 1];
  if (next === undefined) {
    throw new Error(`Missing value for flag ${slice.flag}`);
  }
  return { value: next, nextIndex: index + 1 };
};

const isKnownValueFlag = (flag: string): boolean =>
  flag === '--set' || INT_FLAG_MAP[flag] !== undefined || STRING_FLAG_MAP[flag] !== undefined;

const applyValueFlag = (
  flags: MutableFlags,
  argv: readonly string[],
  index: number,
  slice: TokenSlice,
): number => {
  if (!isKnownValueFlag(slice.flag)) {
    throw new Error(`Unknown flag: ${slice.flag}`);
  }
  const { value, nextIndex } = readFlagValue(argv, index, slice);
  const intKey = INT_FLAG_MAP[slice.flag];
  const strKey = STRING_FLAG_MAP[slice.flag];
  if (slice.flag === '--set') {
    flags.sets.push(value);
  } else if (intKey !== undefined) {
    flags[intKey] = parsePositiveInt(value, slice.flag);
  } else if (strKey !== undefined) {
    flags[strKey] = value;
  }
  return nextIndex;
};

const applyFlagToken = (
  flags: MutableFlags,
  argv: readonly string[],
  index: number,
  token: string,
): number => {
  const slice = splitFlagToken(token);
  const boolKey = BOOLEAN_FLAG_MAP[slice.flag];
  if (boolKey !== undefined) {
    if (slice.inlineValue !== undefined) {
      throw new Error(`Flag ${slice.flag} does not accept a value`);
    }
    flags[boolKey] = true;
    return index;
  }
  return applyValueFlag(flags, argv, index, slice);
};

const createInitialFlags = (): MutableFlags => ({
  json: false,
  help: false,
  sets: [],
  ephemeral: false,
  trace: false,
  oauth: false,
  local: false,
});

export const parseCliArgs = (argv: readonly string[]): ParsedCliArgs => {
  const flags = createInitialFlags();
  const positionals: string[] = [];
  let rawMode = false;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? '';
    if (!rawMode && token === '--') {
      rawMode = true;
    } else if (!rawMode && token.startsWith('-')) {
      index = applyFlagToken(flags, argv, index, token);
    } else {
      positionals.push(token);
    }
  }
  return { command: positionals[0], subargs: positionals.slice(1), positionals, flags };
};
