export interface AuthKeyTarget {
  readonly profile?: string;
  readonly machineId?: string;
}

export interface ParsedAuthKey {
  readonly rawKey: string;
  readonly providerId: string;
  readonly profile?: string;
  readonly machineId?: string;
}

const assertKeySegment = (value: string, label: string): string => {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new Error(`${label} must be non-empty`);
  }
  if (trimmed.includes('@') || trimmed.includes('#')) {
    throw new Error(`${label} must not contain "@" or "#"`);
  }
  return trimmed;
};

const parseDelimitedKey = (trimmed: string, delimiter: '@' | '#'): ParsedAuthKey => {
  const index = trimmed.indexOf(delimiter);
  const providerId = assertKeySegment(trimmed.slice(0, index), 'Provider id');
  const label = delimiter === '@' ? 'Auth profile' : 'Machine id';
  const qualifier = assertKeySegment(trimmed.slice(index + 1), label);
  return delimiter === '@'
    ? { rawKey: trimmed, providerId, profile: qualifier }
    : { rawKey: trimmed, providerId, machineId: qualifier };
};

export const formatAuthKey = (providerId: string, target: AuthKeyTarget = {}): string => {
  const provider = assertKeySegment(providerId, 'Provider id');
  if (target.profile !== undefined && target.machineId !== undefined) {
    throw new Error('Cannot specify both profile and machineId for an auth key');
  }
  if (target.profile !== undefined) {
    return `${provider}@${assertKeySegment(target.profile, 'Auth profile')}`;
  }
  if (target.machineId !== undefined) {
    return `${provider}#${assertKeySegment(target.machineId, 'Machine id')}`;
  }
  return provider;
};

export const parseAuthKey = (rawKey: string): ParsedAuthKey => {
  const trimmed = rawKey.trim();
  if (trimmed.length === 0) {
    throw new Error('Auth key must be non-empty');
  }
  const hasProfile = trimmed.includes('@');
  const hasMachine = trimmed.includes('#');
  if (hasProfile && hasMachine) {
    throw new Error(`Invalid auth key "${rawKey}": cannot contain both "@" and "#"`);
  }
  if (hasProfile) {
    return parseDelimitedKey(trimmed, '@');
  }
  return hasMachine ? parseDelimitedKey(trimmed, '#') : { rawKey: trimmed, providerId: trimmed };
};
