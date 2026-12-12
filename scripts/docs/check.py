"""Check the portable handbook and its Pi skill entry points without a workspace checkout."""
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[2]
PAGES = {p.relative_to(ROOT).as_posix(): p.read_text() for base in ('docs', 'skills')
         for p in (ROOT / base).rglob('*.md') if '.vitepress' not in p.parts}
MARKERS = {
    'index.md': (150, {}),
    'DOMAIN.md': (150, {'Owns': 80}),
    'TERM.md': (150, {'Near terms': 80, 'Use': 50}),
    'PROTOCOL.md': (1200, {'Purpose': 60, 'Preconditions': 150, 'Operations': 600,
                           'Failure and recovery': 200}),
    'SKILL.md': (600, {}),
}
ERRORS = []
LINK = re.compile(r'\[([^\]]+)\]\(([^)]+)\)')


def require(condition, page, correction):
    if not condition:
        ERRORS.append(f'{page}: {correction}')


def check_page(page, text):
    marker = Path(page).name
    cap, sections = MARKERS.get(marker, (600, {}))
    meta, body = '', text
    if text.startswith('---\n'):
        meta, _, body = text[4:].partition('\n---\n')
    keys = set(re.findall(r'^([\w-]+):', meta, re.M))
    expected = {'name', 'description'} if marker == 'SKILL.md' else {'description'}
    if marker == 'index.md':
        expected = set()
    require(keys == expected and (not keys or re.search('^description: .+', meta, re.M)),
            page, f'Use the collection fields {sorted(expected)}.')
    require(len(body.split()) <= cap, page, f'Shorten the page to {cap} words or split it.')
    require(len(re.findall(r'^# .+', body, re.M)) == 1, page, 'Give the page one title.')
    if marker == 'SKILL.md':
        require(f'name: {Path(page).parent.name}' in meta.splitlines(), page, 'Match the skill folder.')
        routes = [line for line in body.splitlines() if line and not line.startswith('# ')]
        require(routes and all(re.fullmatch(r'- \[.+\]\(\.\./\.\./docs/[^)]+\)\.', line) for line in routes),
                page, 'Use task links to docs; move explanations into the owning domain.')
    if sections:
        seen = []
        for title, section in re.findall(r'^## (.+?)\n(.*?)(?=^## |\Z)', body, re.M | re.S):
            seen.append(title)
            limit = sections.get(title, 150 if title == 'Gotchas' else 0)
            require(limit and len(section.split()) <= limit, page, f'Check section {title!r} against {sections}.')
        for title in {'Owns', 'Purpose', 'Operations'} & sections.keys():
            require(title in seen, page, f'Add ## {title}.')
    return re.sub(r'^```.*?^```', '', body, flags=re.M | re.S)


def check_links(page, body):
    for _, href in LINK.findall(body):
        if href.startswith('https://'):
            continue
        route, _, anchor = href.partition('#')
        target = (ROOT / page).parent / route if route else ROOT / page
        if not target.resolve().is_relative_to(ROOT):
            require(False, page, f'Use a portable link instead of {href}.')
            continue
        path = target.resolve().relative_to(ROOT).as_posix()
        require(path in PAGES, page, f'Fix missing handbook page {href}.')
        if path in PAGES and anchor:
            headings = re.findall(r'^#{1,6} (.+)$', PAGES[path], re.M)
            slugs = [re.sub(r'[^\w -]', '', h.lower()).replace(' ', '-') for h in headings]
            require(anchor in slugs, page, f'Fix heading link {href}.')


for name, source in PAGES.items():
    require(re.fullmatch(r'docs/(index\.md|domains/[a-z][a-z0-9-]*/([a-z][a-z0-9-]*|DOMAIN|terms/[a-z0-9-]+/TERM|protocols/[a-z0-9-]+/PROTOCOL)\.md)|skills/zf(-[a-z0-9-]+)?/SKILL\.md', name),
            name, 'Use a domain, annex, term, protocol or skill path.')
    if name.startswith('docs/domains/'):
        owner = '/'.join(name.split('/')[:3]) + '/DOMAIN.md'
        require(owner in PAGES, name, f'Add {owner}.')
        if name == owner:
            require(PAGES['docs/index.md'].count(f'({name[5:]})') == 1, name, 'Add one index row.')
    check_links(name, check_page(name, source))
# Ensure navigation from the agent entry point reaches every guide without a sidebar.
seen = set()
queue = ['docs/index.md']
while queue:
    page = queue.pop()
    if page in seen or page not in PAGES:
        continue
    seen.add(page)
    for _, href in LINK.findall(PAGES[page]):
        if href.startswith('https://'):
            continue
        dest = ((ROOT / page).parent / href.partition('#')[0]).resolve()
        if dest.is_relative_to(ROOT):
            queue.append(dest.relative_to(ROOT).as_posix())
for page in PAGES:
    if page.startswith('docs/'):
        require(page in seen, page, 'Add a route from the domain or a reachable guide.')
if ERRORS:
    sys.exit('\n'.join(ERRORS))
print(f'Validated {len(PAGES)} handbook pages and skill routes.')
