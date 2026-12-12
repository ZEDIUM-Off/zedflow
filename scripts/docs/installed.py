"""Exercise installed resources, runtime imports and a non-TypeScript stdio client without credentials."""
import json
from pathlib import Path
import re
import select
import subprocess
import sys


zf, package = sys.argv[1:]
paths = json.loads(subprocess.check_output([zf, 'docs', 'path', '--json']))
skill = Path(paths['skills'], 'zf-client', 'SKILL.md')
route = re.search(r'\(([^)]+/zcp.md)\)', skill.read_text())[1]
page = (skill.parent / route).resolve()
assert page.is_relative_to(Path(paths['docs']))
assert page.read_bytes() == subprocess.check_output([zf, 'docs', route])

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
    hello = call('initialize', protocolVersion='1')
    assert set(hello['capabilities']) == {'query', 'start'}
    project = call('projects/list')[0]['id']
    machine = next(m for m in call('machines/list', projectId=project) if m['id'] == 'agent')
    assert machine['contract']['id'] == 'agent' and machine['graph']['states']
    run = call('run/start', projectId=project, machineId='agent', requestId='idle')
    view = call('run/read', projectId=project, runId=run['runId'])
    assert not view['interactive'] and not view['events'] and view['data']['turnCount'] == 0
    server.stdin.close()
    assert server.wait(timeout=10) == 0
print('Verified installed skill route in CodeCall, machine configuration, ZCP negotiation and idle launch.')
