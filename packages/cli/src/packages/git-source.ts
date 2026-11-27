export interface GitPackageSource {
  readonly type: 'git';
  readonly raw: string;
  readonly cloneUrl: string;
  readonly host: string;
  readonly maintainer: string;
  readonly repo: string;
  readonly path: string;
  readonly ref?: string;
  readonly pinned: boolean;
}

const GIT_PROTOCOLS = ['https://', 'http://', 'ssh://', 'git://'] as const;
const SCP_PATTERN = /^([a-zA-Z0-9._-]+)@([^:/\s]+):(.+)$/;
const HOST_PATTERN = /^[a-zA-Z0-9.-]+$/;
const INVALID_GIT_CHARS = /(\.\.|\\|\0|\s)/;

const validateHost = (host: string, raw: string): string => {
  const normalized = host.toLowerCase();
  const isValidHost =
    normalized.length > 0 &&
    !normalized.startsWith('.') &&
    !normalized.endsWith('.') &&
    HOST_PATTERN.test(normalized) &&
    (normalized === 'localhost' || normalized.includes('.'));
  if (!isValidHost) {
    throw new Error(`Invalid git host "${host}" in package source "${raw}"`);
  }
  return normalized;
};

const splitPathAndRef = (
  pathAndRef: string,
  raw: string,
): { readonly rawPath: string; readonly normalizedPath: string; readonly ref?: string } => {
  if (pathAndRef.startsWith('/')) {
    throw new Error(`Invalid leading slash in git path for "${raw}"`);
  }
  const atIndex = pathAndRef.indexOf('@');
  const rawPath = (atIndex === -1 ? pathAndRef : pathAndRef.slice(0, atIndex)).replace(/\/+$/, '');
  const normalizedPath = rawPath.endsWith('.git') ? rawPath.slice(0, -4) : rawPath;
  if (atIndex === -1) {
    return { rawPath, normalizedPath };
  }
  const ref = pathAndRef.slice(atIndex + 1);
  if (ref.length === 0 || ref.startsWith('-')) {
    throw new Error(`Invalid git ref in package source "${raw}"`);
  }
  return { rawPath, normalizedPath, ref };
};

const buildGitSource = (
  raw: string,
  cloneUrlPrefix: string,
  host: string,
  pathAndRef: string,
): GitPackageSource => {
  const validHost = validateHost(host, raw);
  const { rawPath, normalizedPath, ref } = splitPathAndRef(pathAndRef, raw);
  const segments = normalizedPath.split('/');
  if (segments.length < 2 || segments.some((seg) => seg.length === 0 || seg === '.')) {
    throw new Error(`Invalid git repository path in "${raw}"`);
  }
  const maintainer = segments[0] ?? '';
  const repo = segments[segments.length - 1] ?? '';
  return {
    type: 'git',
    raw,
    cloneUrl: `${cloneUrlPrefix}${rawPath}`,
    host: validHost,
    maintainer,
    repo,
    path: normalizedPath,
    ...(ref !== undefined ? { ref } : {}),
    pinned: ref !== undefined,
  };
};

const parseGitProtocolUrl = (raw: string, input: string): GitPackageSource => {
  const schemeEnd = input.indexOf('://') + 3;
  const slashIndex = input.indexOf('/', schemeEnd);
  if (slashIndex === -1) {
    throw new Error(`Missing repository path in git URL "${raw}"`);
  }
  const parsedUrl = new URL(input);
  return buildGitSource(
    raw,
    input.slice(0, slashIndex + 1),
    parsedUrl.hostname,
    input.slice(slashIndex + 1),
  );
};

export const isGitShorthand = (input: string): boolean => {
  if (input.startsWith('@') || input.startsWith('/') || input.startsWith('.')) {
    return false;
  }
  const slashIndex = input.indexOf('/');
  if (slashIndex <= 0) {
    return false;
  }
  const host = input.slice(0, slashIndex).toLowerCase();
  return host === 'localhost' || host.includes('.');
};

export const isGitPackageInput = (input: string): boolean =>
  input.startsWith('git:') ||
  GIT_PROTOCOLS.some((protocol) => input.startsWith(protocol)) ||
  SCP_PATTERN.test(input) ||
  isGitShorthand(input);

export const parseGitSource = (raw: string, input: string): GitPackageSource => {
  if (input.length === 0 || INVALID_GIT_CHARS.test(input)) {
    throw new Error(`Unsafe or invalid git package source "${raw}"`);
  }
  if (GIT_PROTOCOLS.some((protocol) => input.startsWith(protocol))) {
    return parseGitProtocolUrl(raw, input);
  }
  const scpMatch = SCP_PATTERN.exec(input);
  if (scpMatch !== null) {
    return buildGitSource(
      raw,
      `${scpMatch[1]}@${scpMatch[2]}:`,
      scpMatch[2] ?? '',
      scpMatch[3] ?? '',
    );
  }
  const slashIndex = input.indexOf('/');
  if (slashIndex <= 0) {
    throw new Error(`Invalid git package source "${raw}"`);
  }
  const host = input.slice(0, slashIndex);
  return buildGitSource(raw, `https://${host.toLowerCase()}/`, host, input.slice(slashIndex + 1));
};
