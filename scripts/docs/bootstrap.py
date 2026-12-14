"""Run the README command with a local release mirror and an offline pnpm fixture."""
from hashlib import sha512
import io
import json
import os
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
    assert len(set(re.findall(r"hash='([a-f0-9]{128})'", script))) == 6
    (folder / 'install.sh').write_text(re.sub(r"hash='[a-f0-9]{128}'", f"hash='{digest}'", script))
    curl = folder / 'curl'
    curl.write_text('''#!/bin/sh
set -eu
if [ "$2" = https://github.com/ZEDIUM-Off/zedflow/releases/latest/download/install.sh ]; then
  cat "$FIXTURE/install.sh"; exit 0
fi
while [ "$1" != -o ]; do shift; done
case "$3" in
  https://registry.npmjs.org/@pnpm/exe.*)
    if [ -n "${TEST_PLATFORM:-}" ]; then
      pkg="exe.$TEST_PLATFORM"
      test "$3" = "https://registry.npmjs.org/@pnpm/$pkg/-/$pkg-$PNPM_VERSION.tgz"
    fi
    cp "$FIXTURE/pnpm.tgz" "$2" ;;
  https://github.com/ZEDIUM-Off/zedflow/releases/download/v"$VERSION"/*) cp "$ROOT/.artifacts/cli/${3##*/}" "$2" ;;
  *) exit 1 ;;
esac
if [ "${CORRUPT:-}" = "$2" ]; then printf 'corrupt' >> "$2"; fi
''')
    curl.chmod(0o755)


with tempfile.TemporaryDirectory(dir=assets, prefix='new user ') as temp:
    work = Path(temp)
    mirror(work)
    for tool in ('sh', 'tar', 'gzip', 'chmod', 'grep', 'dirname', 'mkdir', 'mktemp', 'cat', 'cp', 'rm'):
        (work / tool).symlink_to(shutil.which(tool))
    # Override only the platform probe; every other command uses the host's real Node and runtime.
    (work / 'node').write_text("""#!/bin/sh
if [ "$1" = -p ] && [ -n "${TEST_PLATFORM:-}" ]; then
  exec "$REAL_NODE" --require "$FIXTURE/platform.cjs" "$@"
fi
exec "$REAL_NODE" "$@"
""")
    (work / 'node').chmod(0o755)
    (work / 'platform.cjs').write_text("""
const [os, arch, libc] = process.env.TEST_PLATFORM.split('-');
Object.defineProperties(process, {platform: {value: os}, arch: {value: arch}});
process.report.getReport = () => ({header: {glibcVersionRuntime: !libc}});
""")
    env = dict(ROOT=str(root), FIXTURE=temp, VERSION=version, HOME=temp, PATH=temp,
               REAL_NODE=shutil.which('node'), REAL_PNPM=shutil.which('pnpm'), SHELL='/bin/bash', TMPDIR=temp,
               PNPM_VERSION=json.loads((root / 'package.json').read_text())['packageManager'].split('@')[1])
    zf = work / '.local/bin/zf'
    home = work / '.local/share/zedflow'
    profile = work / ('.bash_profile' if os.uname().sysname == 'Darwin' else '.bashrc')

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
    check = subprocess.check_output(['sh', '-ec', f'. "{profile}"; zf doctor --json'], cwd=work, env=env)
    assert json.loads(check)['active'] == version
    assert not shutil.which('pnpm', path=env['PATH'])

    assert 'Unsupported platform' in install(fail=True, TEST_PLATFORM='win32-x64')
    for platform in ('linux-arm64-musl', 'linux-x64-musl', 'linux-arm64', 'linux-x64'):
        result = install(fail=True, HOME=str(work / platform), TEST_PLATFORM=platform, CORRUPT='pnpm.tgz')
        assert 'Checksum mismatch: pnpm.tgz' in result, result

    for platform in ('darwin-arm64', 'darwin-x64'):
        user = work / platform
        link = user / '.local/bin/zf'
        link.parent.mkdir(parents=True)
        managed = user / '.local/share/zedflow'
        if platform == 'darwin-arm64':
            previous = user / 'checkout/packages/cli'
            entry = previous / 'bin/zf.ts'
            package = '@zf/cli'
        else:
            previous = managed
            entry = previous / 'packages/cli/bin/zf.mjs'
            package = 'zedflow'
        entry.parent.mkdir(parents=True)
        entry.write_text('#!/bin/sh\necho unsafe > "$HOME/ran-legacy"\n')
        entry.chmod(0o755)
        (previous / 'package.json').write_text(json.dumps({'name': package, 'bin': {'zf': './' + str(entry.relative_to(previous))}}))
        link.symlink_to(os.path.relpath(entry, link.parent))
        options = dict(TEST_PLATFORM=platform, SHELL='/bin/zsh', HOME=str(user), PATH=f'{link.parent}:{temp}')
        assert 'checksum' in install(fail=True, CORRUPT='archive.tgz', **options).lower()
        assert link.resolve() == entry and not list(link.parent.glob('zf.legacy-*'))
        assert 'Previous Zedflow launcher saved' in install(**options)
        assert 'Already installed' in install(**options)
        backup, = link.parent.glob('zf.legacy-*')
        assert backup.resolve() == entry and not (user / 'ran-legacy').exists()
        assert link.readlink() == managed / 'bin/zf'
        assert json.loads((managed / 'installations.json').read_text())['active'] == version

    # Rerunning setup must never use a collision as an excuse to delete an existing registry or state.
    selection = (home / 'installations.json').read_bytes()
    zf.unlink()
    zf.write_text('#!/bin/sh\nexec node "$basedir/../zedflow/packages/cli/bin/zf.mjs" "$@"\n')
    shim = zf.read_bytes()
    assert 'Previous Zedflow launcher saved' in install()
    assert any(p.read_bytes() == shim for p in zf.parent.glob('zf.legacy-*'))
    zf.unlink()
    zf.write_text('old custom launcher')
    assert 'Refusing' in install(fail=True)
    assert 'Previous Zedflow launcher saved' in install(ZF_REPLACE_LEGACY='1')
    assert any(p.read_text() == 'old custom launcher' for p in zf.parent.glob('zf.legacy-*'))
    assert (home / 'installations.json').read_bytes() == selection
    assert 'Refusing' in install(fail=True, ZF_INSTALL_HOME=str(work / 'darwin-arm64/checkout'))

    external = work / 'old global/bin/zf'
    external.parent.mkdir(parents=True)
    external.symlink_to(root / 'packages/cli/bin/zf.ts')
    user = work / 'mac user'
    options = dict(TEST_PLATFORM='darwin-arm64', SHELL='/bin/zsh', HOME=str(user), PATH=f'{external.parent}:{temp}')
    install(**options)
    assert external.resolve() == root / 'packages/cli/bin/zf.ts'
    result = subprocess.check_output(['sh','-ec','. "$HOME/.zshrc"; command -v zf; zf --version'],
                                     cwd=work, env={**env, **options}, text=True)
    assert result.splitlines() == [str(user / '.local/bin/zf'), f'Zedflow {version}'], result
    # Terminal.app opens login shells. Never mask an existing .profile with a new .bash_profile.
    options['SHELL'] = '/bin/bash'
    login = user / '.profile'
    login.write_text('# keep this profile\n')
    install(**options)
    assert login.read_text().startswith('# keep this profile\n') and 'export PATH=' in login.read_text()
    assert not (user / '.bash_profile').exists()
    login.unlink()
    install(**options)
    assert 'export PATH=' in (user / '.bash_profile').read_text()
    assert 'old zf still takes precedence' in install(**options)
    print('Verified portable bootstrap, six pnpm targets, legacy migration, collision safety and repeat setup.')
