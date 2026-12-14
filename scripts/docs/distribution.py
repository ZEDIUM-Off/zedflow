"""Exercise the standalone launcher, including a simulated GitHub upgrade, without network access."""
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile


root = Path.cwd()
assets = root / '.artifacts/cli'
version = json.loads((root / 'package.json').read_text())['version']
archive = assets / f'zedflow-{version}.tgz'
manifest = json.loads((assets / f'zedflow-{version}.manifest.json').read_text())
for row in (assets / 'SHA256SUMS').read_text().splitlines():
    digest, name = row.split('  ')
    assert sha256((assets / name).read_bytes()).hexdigest() == digest


def next_release(folder):
    # Only the release manifest and package version change in the test fixture.
    major, minor, patch = version.split('-')[0].split('.')
    target = f'{major}.{minor}.{int(patch) + 1}' if '-' not in version else version.rsplit('.', 1)[0] + '.999999999'
    bundle = folder / 'next.tgz'
    with tarfile.open(archive) as source, tarfile.open(bundle, 'w:gz') as dest:
        for entry in source:
            data = source.extractfile(entry) if entry.isfile() else None
            if entry.name in ('package/package.json', 'package/distribution.json'):
                updated = json.dumps({**json.load(data), 'version': target}).encode()
                entry.size = len(updated)
                data = io.BytesIO(updated)
            dest.addfile(entry, data)
    item = {'name': f'zedflow-{target}.tgz', 'digest': 'sha256:' + sha256(bundle.read_bytes()).hexdigest()}
    releases = [{'tag_name': f'v{target}', 'draft': False, 'prerelease': '-' in target, 'assets': [item]}]
    (folder / 'github.mjs').write_text('''
import {readFileSync} from 'node:fs';
globalThis.fetch=async url=>{
  if(url.startsWith('https://api.github.com/repos/ZEDIUM-Off/zedflow/releases?')){
    return Response.json(''' + json.dumps(releases) + ''');
  }
  if(url.endsWith('.tgz')) return new Response(readFileSync(new URL('./next.tgz',import.meta.url)));
  throw Error('Unexpected request');
};
''')
    return target


with tempfile.TemporaryDirectory(dir=assets) as temp:
    work = Path(temp)
    home = work / 'managed'
    launcher = home / 'bin/zf'
    # Add offline flags to the real pnpm rather than relying on inherited user settings.
    wrapper = work / 'pnpm'
    wrapper.write_text('''#!/bin/sh
if [ "$1" = --version ]; then exec "$REAL_PNPM" --version; fi
exec "$REAL_PNPM" --store-dir="$STORE" --config.cache-dir="$CACHE" "$@" --offline
''')
    wrapper.chmod(0o755)
    env = dict(os.environ, ZF_INSTALL_HOME=str(home), REAL_PNPM=shutil.which('pnpm'),
               STORE=str(root / '.artifacts/pnpm-store'), CACHE=str(root / '.artifacts/pnpm-cache'),
               PATH=f"{work}:{os.environ['PATH']}")
    subprocess.run(['node', assets / 'zf.mjs', 'setup'], cwd=work, env=env, check=True)
    target = next_release(work)

    def run(*args, fail=False, github=False):
        cmd = ['node', '--import', './github.mjs', launcher] if github else [launcher]
        proc = subprocess.run([*cmd, *args, '--json'], cwd=work, env=env, capture_output=True, text=True, timeout=60)
        assert (proc.returncode == 1 if fail else proc.returncode == 0), (args, proc.stderr, proc.stdout)
        return json.loads(proc.stderr if fail else proc.stdout)

    assert 'checksum' in run('install', archive, '--sha256', '0' * 64, fail=True)['error']
    assert run('versions') == []
    assert run('doctor')['active'] == 'none'
    assert run('install', archive)['installed'] == version
    assert not run('versions')[0]['active']
    assert run('use', version)['active'] == version
    assert run('doctor')['docs']
    assert (home / 'versions' / version / 'pnpm-lock.yaml').read_bytes() == (root / 'scripts/distribution/pnpm-lock.yaml').read_bytes()
    installed = run('version')
    assert all(installed[key] == value for key, value in manifest.items())
    assert installed['installation'] == 'managed'
    assert run('update', '--check', github=True)['available']
    assert run('version')['version'] == version
    assert run('update', github=True)['active'] == target
    assert run('version')['version'] == target
    assert 'active' in run('uninstall', target, fail=True)['error']
    # A broken active runtime must not prevent launcher recovery.
    (home / 'versions' / target / 'packages/cli/bin/zf.mjs').unlink()
    assert run('rollback')['active'] == version
    assert run('uninstall', target)['removed'] == target
    assert run('install', '--link', root)['installed'] == 'local'
    assert run('use', 'local')['active'] == 'local'
    assert run('version')['installation'] == 'linked'
    assert 'Git' in run('update', fail=True)['error']
    assert run('rollback')['active'] == version
    assert run('uninstall', 'local')['removed'] == 'local'
    assert (root / 'packages/cli/bin/zf.ts').is_file()
    print('Verified standalone setup, checksum, install, update, rollback, checkout link and uninstall.')
