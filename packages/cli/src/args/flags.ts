type StringFlagKey =
  | 'connect'
  | 'socket'
  | 'attach'
  | 'root'
  | 'cursor'
  | 'input'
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
  | 'scope'
  | 'key'
  | 'provider'
  | 'requestId'
  | 'machine'
  | 'profile'
  | 'status';

type BooleanFlagKey =
  | 'structure'
  | 'allowControl'
  | 'allowStart'
  | 'zcp'
  | 'json'
  | 'help'
  | 'ephemeral'
  | 'trace'
  | 'oauth'
  | 'flat'
  | 'open';

type IntFlagKey = 'maxStates' | 'restartLimit' | 'limit';

export const STRING_FLAG_MAP: Readonly<Record<string, StringFlagKey>> = {
  '--connect': 'connect',
  '--socket': 'socket',
  '--attach': 'attach',
  '--root': 'root',
  '--cursor': 'cursor',
  '--input': 'input',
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
  '--scope': 'scope',
  '--key': 'key',
  '--provider': 'provider',
  '--request-id': 'requestId',
  '--machine': 'machine',
  '--profile': 'profile',
  '--status': 'status',
};

export const BOOLEAN_FLAG_MAP: Readonly<Record<string, BooleanFlagKey>> = {
  '--structure': 'structure',
  '--zcp': 'zcp',
  '--allow-start': 'allowStart',
  '--allow-control': 'allowControl',
  '--json': 'json',
  '--help': 'help',
  '-h': 'help',
  '--ephemeral': 'ephemeral',
  '--trace': 'trace',
  '--oauth': 'oauth',
  '--flat': 'flat',
  '--open': 'open',
};

export const INT_FLAG_MAP: Readonly<Record<string, IntFlagKey>> = {
  '--max-states': 'maxStates',
  '--restart-limit': 'restartLimit',
  '--limit': 'limit',
};
