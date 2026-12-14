"""Independent ZCP 0.2.0 consumer: Python standard library only, no TS protocol helpers."""
import json
import socket
import subprocess
import sys

child = None
connection = None
if len(sys.argv) > 1:
    connection = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    connection.settimeout(5)
    connection.connect(sys.argv[1])
    reader = connection.makefile('r', encoding='utf-8')
    writer = connection.makefile('w', encoding='utf-8')
else:
    child = subprocess.Popen(
        ['node', 'packages/server/tests/support/stdio-host.ts'],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        text=True, encoding='utf-8',
    )
    reader, writer = child.stdout, child.stdin

updates = []
request_id = 0

def call(method, params):
    global request_id
    request_id += 1
    writer.write(json.dumps({'jsonrpc': '2.0', 'id': request_id,
                             'method': method, 'params': params}) + '\n')
    writer.flush()
    while True:
        line = reader.readline()
        assert line, 'unexpected EOF'
        frame = json.loads(line)
        assert frame['jsonrpc'] == '2.0'
        if frame.get('method') == 'run/update':
            updates.append(frame['params'])
            continue
        assert frame['id'] == request_id, frame
        return frame

try:
    assert call('initialize', {'protocolVersion': '1'})['error']['code'] == -32602
    hello = call('initialize', {'protocolVersion': '0.2.0'})['result']
    assert hello['protocolVersion'] == '0.2.0'
    assert set(hello['capabilities']) == {'query', 'check', 'send', 'start', 'resume'}
    assert call('projects/list', {})['error']['code'] == -32601
    assert call('roots/list', {})['result'] == [{'id': 'root', 'name': 'Scoped fake'}]
    assert call('machines/list', {'rootId': 'root'})['result'][0]['id'] == 'counter'
    target = {'rootId': 'root', 'runId': 'run'}
    assert call('runs/list', {'rootId': 'root', 'limit': 1})['result']['items'][0]['runId'] == 'run'
    assert call('run/read', target)['result']['data'] == {'count': 0}
    sub = dict(target, subscriptionId='python')
    assert call('run/subscribe', sub)['result'] == {'subscriptionId': 'python'}
    assert len(updates) == 1 and updates[0]['sequence'] == 1
    assert updates[0]['update']['type'] == 'snapshot'
    assert updates[0]['update']['view']['rootId'] == 'root'
    assert call('run/check', dict(target, event={'type': 'ADD'}))['result']['status'] == 'accepted'
    assert call('run/send', dict(target, requestId='python-1', event={'type': 'ADD'}))['result']['persisted']
    assert updates[-1]['sequence'] == 2
    assert updates[-1]['update']['view']['version'] == 1
    assert call('run/query', dict(target, name='count', limit=1))['result']['items'] == [1]
    assert call('run/start', {'rootId': 'root', 'machineId': 'counter', 'requestId': 'py-start'})['result']['runId'] == 'run'
    assert call('run/resume', target)['result']['runId'] == 'run'
    assert call('run/read', dict(target, path='/private'))['error']['code'] == -32602
    assert call('run/read', {'projectId': 'root', 'runId': 'run'})['error']['code'] == -32602
    denied = call('run/read', dict(target, rootId='/private'))
    assert denied['error'] == {'code': -32000, 'message': 'Host operation failed'}
    assert call('eval', {'code': 'process.exit()'})['error']['code'] == -32601
    assert call('run/unsubscribe', {'subscriptionId': 'python'})['result'] == {}
    print(json.dumps({'peer': 'python-stdlib', 'transport': 'unix' if connection else 'stdio',
                      'operations': 12, 'snapshots': len(updates), 'negative_cases': 6, 'passed': True}))
finally:
    writer.close()
    reader.close()
    if connection:
        connection.close()
    if child:
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()
            raise
        assert child.returncode == 0, child.stderr.read()
        child.stderr.close()
