"""Type-check opted-in host examples from the same pages installed with the CLI."""
from pathlib import Path
import re
import subprocess
import tempfile


with tempfile.TemporaryDirectory(dir='.artifacts') as directory:
    files = []
    for page in [Path('README.md'), *sorted(Path('docs/domains').rglob('*.md'))]:
        fence = 'ts' if page.name == 'README.md' else 'ts [host]'
        blocks = re.findall(r'^```' + re.escape(fence) + r'\n(.*?)^```', page.read_text(), re.M | re.S)
        for number, block in enumerate(blocks):
            target = Path(directory, f'{page.parent.name}-{page.stem}-{number}.ts')
            target.write_text(block)
            files.append(str(target))
    if not files:
        raise SystemExit('Missing host examples')
    subprocess.run(['pnpm', 'exec', 'tsc', '--strict', '--module', 'nodenext', '--target', 'es2023',
                    '--noEmit', '--skipLibCheck', '--allowImportingTsExtensions',
                    '--verbatimModuleSyntax', '--exactOptionalPropertyTypes',
                    '--noUncheckedIndexedAccess', *files], check=True)
    print(f'Checked {len(files)} host examples.')
