"""Gate the test pyramid of one package, or of the repository: exit 0 and print its shape as
JSON, or exit 1.

Usage: pyramid-gate.py <package> [--base <ref>] [--committed]
       pyramid-gate.py --repository

Checks, in order: the package declares the same dependencies as on `<ref>`; the package tests
import only the package, its declared dependencies and Node; typecheck and lint pass; a fresh run
attests the package and `tests/`; units outnumber package business tests; with `--committed`, the
working tree is clean after the run, so the attested lockfiles are the committed ones. Command
output goes to stderr: stdout holds the JSON.

`--repository` runs nothing: it sums the passing tests of the committed lockfiles, units and
package business tests from `packages/**/tests.lock.toon` and repository tests from
`tests/tests.lock.toon`, and requires units > business > repository > 0.
"""

import json
from pathlib import Path
import re
import subprocess
import sys

# The code before a string literal that makes the literal a module specifier.
SPECIFIER_BEFORE = re.compile(r'(?:(?<![\w$.])(?:from|import)\s*|(?<![\w$.])import\s*\(\s*)$')
# The last significant character or keyword after which `/` opens a regular expression.
REGEX_AFTER = re.compile(r'(?:[(,=:\[!&|?{};+\-*%<>~^]|(?<![\w$])(?:return|typeof|case|in|of))\s*$')
FREE = ('node:', 'vite-plus')
KINDS = ('dependencies', 'devDependencies', 'peerDependencies')


def fail(message):
    print(f'pyramid-gate: {message}', file=sys.stderr)
    raise SystemExit(1)


def command(*argv):
    if subprocess.run(argv, stdout=sys.stderr).returncode != 0:
        fail(f'`{" ".join(argv)}` failed')


def declared(text):
    manifest = json.loads(text)
    return {kind: manifest.get(kind, {}) for kind in KINDS}


def specifiers(text):
    """Module specifiers of import and export declarations and of `import()` calls.

    Text inside a string, a template literal or a comment is data: a machine source that a test
    writes to disk names its own imports, which are not imports of the test.
    """
    found = []
    code = []
    templates = []  # Brace depth of each open `${` of the template literals around the cursor.
    i = 0
    while i < len(text):
        char, pair = text[i], text[i:i + 2]
        if pair == '//':
            i = text.find('\n', i)
            i = len(text) if i < 0 else i
        elif pair == '/*':
            end = text.find('*/', i + 2)
            i = len(text) if end < 0 else end + 2
        elif char in '\'"':
            end = i + 1
            while end < len(text) and text[end] not in (char, '\n'):
                end += 2 if text[end] == '\\' else 1
            if SPECIFIER_BEFORE.search(''.join(code[-64:])):
                found.append(text[i + 1:end])
            code.append('""')
            i = end + 1
        elif char == '`' or (char == '}' and templates and templates[-1] == 0):
            if char == '}':
                templates.pop()
            end = i + 1
            while end < len(text) and text[end] != '`' and text[end:end + 2] != '${':
                end += 2 if text[end] == '\\' else 1
            if text[end:end + 2] == '${':
                templates.append(0)
                i = end + 2
            else:
                i = end + 1
            code.append('""')
        elif char == '/' and REGEX_AFTER.search(''.join(code[-64:]) or '('):
            end, in_class = i + 1, False
            while end < len(text) and text[end] != '\n' and (in_class or text[end] != '/'):
                in_class = (in_class or text[end] == '[') and text[end] != ']'
                end += 2 if text[end] == '\\' else 1
            code.append('/r/')
            i = end + 1
        else:
            if templates and char in '{}':
                templates[-1] += 1 if char == '{' else -1
            code.append(char)
            i += 1
    return found


def test_files(base):
    files = set((base / 'src').rglob('*.unit.test.ts'))
    files.update(p for p in (base / 'tests').rglob('*.ts'))
    return sorted(files)


def foreign_imports(package_name, base, manifest):
    """Imports of the package tests that leave the package and its declared dependencies.

    A devDependency that the package declared before the migration counts as declared: the
    unchanged-manifest check against the base ref already forbids adding one.
    """
    allowed = {package_name, *manifest['dependencies'], *manifest['devDependencies']}
    found = []
    for path in test_files(base):
        for specifier in specifiers(path.read_text()):
            if specifier.startswith('.'):
                inside = (path.parent / specifier).resolve().is_relative_to(base.resolve())
            else:
                name = '/'.join(specifier.split('/')[:2 if specifier.startswith('@') else 1])
                inside = name in allowed or specifier.startswith(FREE)
            if not inside:
                found.append(f'{path}: {specifier}')
    return found


def shape(base):
    """Passing test counts per level, read from the lockfile that the run just wrote."""
    counts = {'unit': 0, 'business': 0}
    for line in (base / 'tests.lock.toon').read_text().splitlines():
        if line.startswith('  "'):
            path, _sha, _result, passed = line.strip().rsplit(',', 3)
            counts['unit' if '/src/' in path else 'business'] += int(passed)
    return counts


def repository():
    """The pyramid of the whole repository, read from the lockfiles committed at HEAD.

    Quality guardrails under `tests/quality/` are tracked separately from repository
    workflow tests so meta-checks of repository rules do not distort the test pyramid.
    """
    counts = {'unit': 0, 'business': 0, 'repository': 0, 'quality': 0}
    files = subprocess.check_output(['git', 'ls-tree', '-r', '--name-only', 'HEAD'], text=True)
    locks = [f for f in files.splitlines()
             if f == 'tests/tests.lock.toon'
             or (f.startswith('packages/') and f.endswith('/tests.lock.toon')
                 and '/node_modules/' not in f)]
    for lock in locks:
        text = subprocess.check_output(['git', 'show', f'HEAD:{lock}'], text=True)
        for line in text.splitlines():
            if line.startswith('  "'):
                path, _sha, _result, passed = line.strip().rsplit(',', 3)
                if lock.startswith('tests/'):
                    level = 'quality' if path.startswith('"tests/quality/') else 'repository'
                else:
                    level = 'unit' if '/src/' in path else 'business'
                counts[level] += int(passed)
    if not counts['unit'] > counts['business'] > counts['repository'] > 0:
        fail(f'not a pyramid: {counts}')
    print(json.dumps(counts))


def without_unit(base):
    """Source modules with no unit file beside them: the reviewer judges each one."""
    return sorted(str(p) for p in (base / 'src').rglob('*.ts')
                  if not p.name.endswith('.test.ts') and p.name != 'index.ts'
                  and not p.with_name(p.stem + '.unit.test.ts').is_file())


def gate(package, ref, committed):
    base = Path('packages', package)
    manifest_text = (base / 'package.json').read_text()
    manifest_json = json.loads(manifest_text)
    manifest = declared(manifest_text)
    before = subprocess.run(['git', 'show', f'{ref}:{base}/package.json'],
                            capture_output=True, text=True)
    if before.returncode != 0 or declared(before.stdout) != manifest:
        fail(f'{base}/package.json declares other dependencies than on {ref}')
    foreign = foreign_imports(manifest_json['name'], base, manifest)
    if foreign:
        fail('package tests import outside the declared dependencies:\n' + '\n'.join(foreign))
    command('pnpm', 'typecheck')
    command('pnpm', 'exec', 'vp', 'check', '--deny-warnings')
    command('python3', 'scripts/testing/attest.py', package)
    command('python3', 'scripts/testing/attest.py', 'tests')
    counts = shape(base)
    if not counts['unit'] > counts['business'] > 0:
        fail(f'not a pyramid: {counts}')
    dirty = subprocess.check_output(['git', 'status', '--porcelain'], text=True)
    if committed and dirty:
        fail('uncommitted changes remain after the run:\n' + dirty)
    print(json.dumps({'package': package, **counts, 'withoutUnit': without_unit(base)}))


if __name__ == '__main__':
    arguments = sys.argv[1:]
    if arguments == ['--repository']:
        repository()
        raise SystemExit(0)
    ref = 'main'
    if '--base' in arguments:
        at = arguments.index('--base')
        ref = arguments[at + 1]
        del arguments[at:at + 2]
    committed = '--committed' in arguments
    arguments = [a for a in arguments if a != '--committed']
    if len(arguments) != 1:
        raise SystemExit(__doc__)
    gate(arguments[0], ref, committed)
