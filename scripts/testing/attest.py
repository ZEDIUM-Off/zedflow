"""Attest a complete, fresh test run of one scope in a versioned lockfile.

Usage: attest.py <scope> [--check]

A scope is a package path under `packages/` (`config`, `machines/agent`), whose lockfile is
`packages/<scope>/tests.lock.toon`, or `tests`, the repository level, whose lockfile is
`tests/tests.lock.toon`. A partial, skipped or failed run never becomes an attestation.
`--check` runs nothing: it tells whether the lockfile still attests the current inputs.
"""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile

SHARED = ('pnpm-lock.yaml', 'package.json', 'pnpm-workspace.yaml', 'tsconfig.json',
          'vite.config.ts', 'scripts/testing/attest.py')
LOCK = 'tests.lock.toon'


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def manifest(package):
    return json.loads(Path('packages', package, 'package.json').read_text())


def all_packages():
    """Every workspace package path relative to `packages/`."""
    found = []
    for path in Path('packages').rglob('package.json'):
        if 'node_modules' in path.parts:
            continue
        found.append(str(path.parent.relative_to('packages')))
    return sorted(found)


def workspace_map():
    """Map npm package names (`@zf/...`) to relative paths under `packages/`."""
    return {manifest(pkg)['name']: pkg for pkg in all_packages()}


def closure(package, by_name=None, seen=None):
    """The package and the workspace packages that it declares, transitively."""
    by_name = workspace_map() if by_name is None else by_name
    seen = set() if seen is None else seen
    if package not in seen:
        seen.add(package)
        for name in manifest(package).get('dependencies', {}):
            if name in by_name:
                closure(by_name[name], by_name, seen)
    return seen


class Scope:
    def __init__(self, name):
        self.repository = name == 'tests'
        if not self.repository and not Path('packages', name, 'package.json').is_file():
            raise SystemExit(f'Unknown scope {name}: a package path under `packages/`, or `tests`')
        self.label = 'tests' if self.repository else manifest(name)['name']
        self.target = 'tests/' if self.repository else f'packages/{name}/'
        self.nested = ([] if self.repository
                       else [p for p in all_packages() if p.startswith(f'{name}/')])
        # A test filter matches any part of a path: `tests/` alone also selects package tests.
        excludes = (['--exclude', 'packages/**'] if self.repository
                    else [item for sub in self.nested for item in ('--exclude', f'packages/{sub}/**')])
        self.selection = [self.target, *excludes]
        self.lock = Path(self.target, LOCK)
        self.packages = all_packages() if self.repository else sorted(closure(name))
        self.name = name

    def expected(self):
        """Every test file of the scope: a run that misses one attests nothing."""
        if self.repository:
            return set(Path('tests').rglob('*.test.ts'))
        files = set(Path(self.target, 'src').rglob('*.unit.test.ts'))
        files.update(Path(self.target, 'tests').rglob('*.test.ts'))
        nested_prefixes = tuple(f'packages/{sub}/' for sub in self.nested)
        return {f for f in files if not str(f).startswith(nested_prefixes)}

    def inputs(self):
        files = {Path(p) for p in SHARED}
        roots = [Path('scripts/lint')] + ([Path('tests')] if self.repository else [])
        if 'kit' in self.packages:
            roots.extend([Path('skills'), Path('docs')])
        for package in self.packages:
            base = Path('packages', package)
            files.update(p for p in (base / 'package.json', base / 'tsconfig.json') if p.is_file())
            roots += [base / 'src', base / 'tests', base / 'bin']
        for root in roots:
            files.update(p for p in root.rglob('*') if p.is_file() and p.name != LOCK)
        entries = [(str(p), digest(p)) for p in sorted(files)]
        return hashlib.sha256(json.dumps(entries).encode()).hexdigest()


def run(scope):
    artifacts = Path('.artifacts')
    artifacts.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=artifacts) as directory:
        report = Path(directory, 'report.json')
        subprocess.run(['pnpm', 'exec', 'vp', 'test', 'run', *scope.selection,
                        '--reporter=json', f'--outputFile={report}'], check=True)
        return json.loads(report.read_text())


def attest(scope):
    before = scope.inputs()
    result = run(scope)
    rows = {}
    for suite in result['testResults']:
        path = Path(suite['name']).relative_to(Path.cwd())
        cases = suite['assertionResults']
        if (path in rows or suite['status'] != 'passed' or not cases
                or any(case['status'] != 'passed' for case in cases)):
            raise ValueError(f'Incomplete or duplicate result: {path}')
        rows[path] = f'  {json.dumps(str(path))},{digest(path)},passed,{len(cases)}'
    if (not result['success'] or not rows or rows.keys() != scope.expected()
            or scope.inputs() != before):
        raise ValueError('Scope inventory or inputs changed, or results are incomplete')
    node = subprocess.check_output(
        ['node', '-p', '`${process.version}/${process.platform}/${process.arch}`'],
        text=True).strip()
    lines = ['schema: 1', f'scope: {json.dumps(scope.label)}', f'runtime: {node}',
             f'inputsSha256: {before}', f'files[{len(rows)}]{{path,sha256,result,passed}}:']
    scope.lock.write_text('\n'.join(lines + [rows[path] for path in sorted(rows)]) + '\n')
    print(f'{scope.lock}: {len(rows)} files attested')


def check(scope):
    """Exit 0 when the lockfile attests the current inputs: the scope needs no new run."""
    if not scope.lock.is_file():
        raise SystemExit(f'{scope.lock}: missing; run the attestation')
    text = scope.lock.read_text()
    if f'inputsSha256: {scope.inputs()}\n' in text:
        print(f'{scope.lock}: current')
        return
    attested = {}
    for line in text.splitlines():
        if line.startswith('  "'):
            path, sha, _result, _passed = line.strip().rsplit(',', 3)
            attested[Path(json.loads(path))] = sha
    current = scope.expected()
    changed = sorted(str(p) for p in current if attested.get(p) != digest(p))
    removed = sorted(str(p) for p in attested.keys() - current)
    for path in changed:
        print(f'changed or new: {path}')
    for path in removed:
        print(f'removed: {path}')
    if not changed and not removed:
        print('changed: a source, a support file or the configuration, not a test file')
    raise SystemExit(f'{scope.lock}: stale; run the attestation')


if __name__ == '__main__':
    arguments = [a for a in sys.argv[1:] if a != '--check']
    if len(arguments) != 1:
        raise SystemExit(__doc__)
    (check if '--check' in sys.argv[1:] else attest)(Scope(arguments[0]))
