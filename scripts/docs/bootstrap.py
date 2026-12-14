"""Run the README command with a local release mirror and an offline pnpm fixture."""
from hashlib import sha512
import io
import json
from pathlib import Path
import re
import shutil
import subprocess
import tarfile
import tempfile


root = Path.cwd()
assets = root / '.artifacts/cli'
version = json.loads((root / 'package.json').read_text())['version']
command = 'curl -fsSL https://github.com/ZEDIUM-Off/zedflow/releases/latest/download/install.sh | sh'
assert command in (root / 'README.md').read_text()


def mirror(folder):
    # Test the generated installer with a small private pnpm delegating to the offline store.
    wrapper = b'''#!/bin/sh
if [ "$1" = --version ]; then exec "$REAL_PNPM" --version; fi
exec "$REAL_PNPM" --store-dir="$ROOT/.artifacts/pnpm-store" --config.cache-dir="$ROOT/.artifacts/pnpm-cache" "$@" --offline
'''
    with tarfile.open(folder / 'pnpm.tgz', 'w:gz') as archive:
        entry = tarfile.TarInfo('package/pnpm')
        entry.size = len(wrapper)
        archive.addfile(entry, io.BytesIO(wrapper))
    digest = sha512((folder / 'pnpm.tgz').read_bytes()).hexdigest()
    script = (assets / 'install.sh').read_text()
    assert len(set(re.findall(r"hash='([a-f0-9]{128})'", script))) == 4
    (folder / 'install.sh').write_text(re.sub(r"hash='[a-f0-9]{128}'", f"hash='{digest}'", script))
    curl = folder / 'curl'
    curl.write_text('''#!/bin/sh
set -eu
if [ "$2" = https://github.com/ZEDIUM-Off/zedflow/releases/latest/download/install.sh ]; then
  cat "$FIXTURE/install.sh"; exit 0
fi
while [ "$1" != -o ]; do shift; done
case "$3" in
  https://registry.npmjs.org/@pnpm/exe.linux-*/-/exe.linux-*.tgz) cp "$FIXTURE/pnpm.tgz" "$2" ;;
  https://github.com/ZEDIUM-Off/zedflow/releases/download/v"$VERSION"/*) cp "$ROOT/.artifacts/cli/${3##*/}" "$2" ;;
  *) exit 1 ;;
esac
if [ "${CORRUPT:-}" = "$2" ]; then printf 'corrupt' >> "$2"; fi
''')
    curl.chmod(0o755)


with tempfile.TemporaryDirectory(dir=assets, prefix='new user ') as temp:
    work = Path(temp)
    mirror(work)
    for tool in ('node', 'sh', 'tar', 'gzip', 'sha256sum', 'sha512sum', 'chmod', 'ln', 'mv', 'grep',
                 'dirname', 'mkdir', 'mktemp', 'cat', 'cp', 'readlink', 'rm'):
        (work / tool).symlink_to(shutil.which(tool))
    env = dict(ROOT=str(root), FIXTURE=temp, VERSION=version, HOME=temp, PATH=temp,
               REAL_PNPM=shutil.which('pnpm'), SHELL='/bin/bash', TMPDIR=temp)
    zf = work / '.local/bin/zf'
    home = work / '.local/share/zedflow'
    profile = work / '.bashrc'

    def install(fail=False, **variables):
        result = subprocess.run(['sh', '-ec', command], cwd=work, env={**env, **variables},
                                capture_output=True, text=True, timeout=60)
        assert (result.returncode != 0) == fail, (result.stdout, result.stderr)
        return result.stdout + result.stderr

    zf.parent.mkdir(parents=True)
    zf.write_text('keep')
    assert 'Refusing' in install(fail=True) and zf.read_text() == 'keep'
    zf.unlink()
    for file in ('zf.mjs', 'pnpm.tgz', 'archive.tgz'):
        install(fail=True, CORRUPT=file)
        assert not home.exists() and not zf.exists() and not profile.exists()
        assert not list(home.parent.glob('.zedflow-setup-*'))
    install()
    assert 'Already installed' in install()
    assert profile.read_text().count('export PATH=') == 1
    check = subprocess.check_output(['sh', '-ec', '. "$HOME/.bashrc"; zf doctor --json'], cwd=work, env=env)
    assert json.loads(check)['active'] == version
    assert not shutil.which('pnpm', path=env['PATH'])
    print('Verified README bootstrap without global pnpm, collision safety, integrity and repeated setup.')
