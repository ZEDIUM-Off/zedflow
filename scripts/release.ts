import { execFileSync } from 'node:child_process';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, readJson } from '../packages/cli/src/distribution/manifest.ts';
import { version } from '../packages/cli/src/distribution/versions.ts';
import { PROTOCOL_VERSION } from '../packages/server/src/protocol.ts';

const info = describe(process.cwd(), PROTOCOL_VERSION);
const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trim();
const notes = (): string => {
  const section = readFileSync('CHANGELOG.md', 'utf8')
    .split(/^## /m)
    .slice(1)
    .find((text) => text.split(/\s/)[0] === info.version);
  if (!section) {
    throw new Error(`Missing changelog for ${info.version}`);
  }
  return `# Zedflow v${section.trim()}\n`;
};
const checkAttestations = (): void => {
  const files = globSync(['packages/*/package.json', 'packages/machines/*/package.json']);
  const scopes = files.map((file) => file.slice('packages/'.length, -'/package.json'.length));
  for (const scope of [...scopes, 'tests']) {
    execFileSync('python3', ['scripts/testing/attest.py', scope, '--check'], { stdio: 'inherit' });
  }
};
const draft = (): void => {
  const path = `.artifacts/cli/zedflow-${info.version}`;
  if (
    !info.commit ||
    git('status', '--porcelain') ||
    !isDeepStrictEqual(info, readJson(`${path}.manifest.json`))
  ) {
    throw new Error('Qualify a clean, committed revision before drafting');
  }
  checkAttestations();
  execFileSync('sha256sum', ['--check', 'SHA256SUMS'], { cwd: '.artifacts/cli', stdio: 'inherit' });
  writeFileSync(`${path}.md`, notes());
  console.log(`Local release notes: ${path}.md`);
};
const prepare = (target: string | undefined): void => {
  const next = version.parse(target);
  const text = readFileSync('package.json', 'utf8');
  const updated = text.replace(`"version": "${info.version}"`, `"version": "${next}"`);
  if (next !== info.version && updated === text) {
    throw new Error('Cannot locate distribution version');
  }
  writeFileSync('package.json', updated);
  console.log(
    `Distribution ${next}. Review component and protocol versions independently; update CHANGELOG.md.`,
  );
};
const [command, target] = process.argv.slice(2);
if (command === 'prepare') {
  prepare(target);
} else if (command === 'draft') {
  draft();
} else if (command === 'plan') {
  const base = git(
    'describe',
    '--always',
    '--tags',
    '--abbrev=0',
    '--match',
    'v[0-9]*',
    '--match',
    'codecall-*',
  );
  console.log(JSON.stringify(info, null, 2));
  const ref = target ?? (base.startsWith('v') || base.startsWith('codecall-') ? base : undefined);
  const range = ref
    ? `${git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`)}..HEAD`
    : 'HEAD';
  console.log(git('log', '--oneline', range));
} else {
  throw new Error('Expected plan, prepare or draft');
}
