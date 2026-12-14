"""Exercise installed resources, runtime imports and a non-TypeScript stdio client without credentials."""
import http.client
import json
import os
from pathlib import Path
import re
import select
import socket
import subprocess
import sys


zf, package = sys.argv[1:]
paths = json.loads(subprocess.check_output([zf, 'docs', 'path', '--json']))
skill = Path(paths['skills'], 'zf-client', 'SKILL.md')
route = re.search(r'\(([^)]+/zcp.md)\)', skill.read_text())[1]
page = (skill.parent / route).resolve()
assert page.is_relative_to(Path(paths['docs']))
assert page.read_bytes() == subprocess.check_output([zf, 'docs', route])


def request_local(port, method, target, host=None):
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
    try:
        headers = {} if host is None else {'Host': host}
        conn.request(method, target, headers=headers)
        resp = conn.getresponse()
        return resp.status, dict(resp.getheaders()), resp.read()
    finally:
        conn.close()


for invalid in (
    ['docs', 'path', '--open'],
    ['docs', '--open', '--json'],
    ['docs', '--open', '--root', 'demo'],
    ['docs', '../package.json', '--open'],
):
    bad = subprocess.run([zf, *invalid], capture_output=True, text=True)
    assert bad.returncode == 1 and 'Documentation must not load this file' not in bad.stderr, bad

headless_env = {**os.environ, 'SSH_CONNECTION': '1', 'DISPLAY': '', 'WAYLAND_DISPLAY': ''}
site = Path(package, 'docs-site')
with subprocess.Popen([zf, 'docs', 'domains/clients/hosting.md', '--open'],
                      text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                      env=headless_env) as docs_proc:
    try:
        if not select.select([docs_proc.stdout], [], [], 15)[0]:
            raise TimeoutError('docs --open did not print URL')
        first_line = docs_proc.stdout.readline().strip()
        match = re.search(r'http://127\.0\.0\.1:(\d+)/domains/clients/hosting\.html$', first_line)
        assert match, first_line
        port = int(match.group(1))
        status, headers, body = request_local(port, 'GET', '/domains/clients/hosting.html')
        assert status == 200 and 'text/html' in headers.get('Content-Type', '')
        assert body == (site / 'domains/clients/hosting.html').read_bytes()
        status, headers, body = request_local(port, 'GET', '/')
        assert status == 200 and body == (site / 'index.html').read_bytes()
        status, headers, body = request_local(port, 'HEAD', '/brand.css')
        assert status == 200 and 'text/css' in headers.get('Content-Type', '') and body == b''
        assert int(headers['Content-Length']) == (site / 'brand.css').stat().st_size
        search_chunk = next((site / 'assets/chunks').glob('@localSearchIndex*.js'))
        status, headers, _ = request_local(port, 'GET', f'/assets/chunks/{search_chunk.name}')
        assert status == 200 and 'text/javascript' in headers.get('Content-Type', '')
        font_file = next((site / 'assets').glob('*.woff2'))
        status, headers, _ = request_local(port, 'GET', f'/assets/{font_file.name}')
        assert status == 200 and headers.get('Content-Type') == 'font/woff2'
        assert request_local(port, 'GET', '/%2e%2e/package.json')[0] == 403
        assert request_local(port, 'GET', '/', host='evil.example')[0] == 403
        assert request_local(port, 'POST', '/')[0] == 405
        docs_proc.terminate()
        assert docs_proc.wait(timeout=10) == 0
    finally:
        if docs_proc.poll() is None:
            docs_proc.terminate()
            try:
                docs_proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                docs_proc.kill()
                docs_proc.wait(timeout=5)

try:
    with socket.create_connection(('127.0.0.1', port), timeout=1):
        raise AssertionError('docs --open did not release loopback port')
except OSError:
    pass

# The README changes only the proposed program, not the machine's acceptance rule.
sort = Path('sort')
(sort / '.zedflow').mkdir(parents=True)
source = Path(package, 'examples/verify-sort.ts').read_text()
for expected, program in [('verified', source), ('rejected', source.replace('.sort((a, b) => a - b)', '.sort()'))]:
    (sort / 'verify-sort.ts').write_text(program)
    result = json.loads(subprocess.check_output(
        [zf, 'run', './verify-sort.ts', '--global-dir', 'home', '--json'], cwd=sort))
    assert result['status'] == 'done' and result['state'] == expected and result['durable'], result

Path('demo/.zedflow').mkdir(parents=True)
Path('home').mkdir()
Path('demo/zedflow.config.ts').write_text('''
import { createActor, toPromise } from 'xstate';
import { codeCall, getDocsPath, loadZedflowSkills } from '@zf/kit';
import { agentMachine } from '@zf/machines/agent';
if (getDocsPath() !== %s) throw Error('Wrong installation');
const skills = loadZedflowSkills();
const logic = codeCall.configure({ skills });
const source = `const route = await skills.read('zf-client');
  const link = route.match(/[(]([^)]*zcp[.]md)[)]/)?.[1];
  return link && (await docs.read(link)).includes('run/subscribe');`;
const input = { name: 'codemode', toolCallId: 'offline', arguments: { source } };
const result = await toPromise(createActor(logic, { input }).start());
if (result.output !== true) throw Error(result.error ?? 'Missing installed protocol guide');
export default { machines: { agent: agentMachine.configure({ skills }) } };
''' % json.dumps(str(Path(package, 'docs'))))


def call(method, **params):
    frame = {'jsonrpc': '2.0', 'id': method, 'method': method, 'params': params}
    print(json.dumps(frame), file=server.stdin, flush=True)
    if not select.select([server.stdout], [], [], 20)[0]:
        server.kill()
        raise TimeoutError(method)
    reply = json.loads(server.stdout.readline())
    assert reply['id'] == method and 'result' in reply, reply
    return reply['result']


with subprocess.Popen([zf, 'serve', 'demo', '--global-dir', 'home', '--allow-start', '--structure'],
                      text=True, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as server:
    hello = call('initialize', protocolVersion='0.2.0')
    assert hello['protocolVersion'] == '0.2.0'
    assert set(hello['capabilities']) == {'query', 'start'}
    root = call('roots/list')[0]['id']
    machine = next(m for m in call('machines/list', rootId=root) if m['id'] == 'agent')
    assert machine['contract']['id'] == 'agent' and machine['graph']['states']
    run = call('run/start', rootId=root, machineId='agent', requestId='idle')
    view = call('run/read', rootId=root, runId=run['runId'])
    assert not view['interactive'] and not view['events'] and view['data']['turnCount'] == 0
    server.stdin.close()
    assert server.wait(timeout=10) == 0
print('Verified installed docs --open, skill route in CodeCall, machine configuration, ZCP negotiation and idle launch.')
