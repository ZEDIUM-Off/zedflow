import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it } from 'vite-plus/test';
import { limitsFor } from './options.ts';
import { Wire } from './wire.ts';

const open = (maxFrameBytes = 1024) => {
  const input = new PassThrough();
  const output = new PassThrough();
  output.resume();
  const wire = new Wire(input, output, limitsFor({ maxFrameBytes }));
  const received: unknown[] = [];
  wire.receive = (value) => received.push(value);
  return { input, output, wire, received };
};

describe('bounded NDJSON wire', () => {
  it('handles fragmented multibyte UTF-8 and multiple CRLF/LF frames', () => {
    const peer = open();
    const frame = Buffer.from('{"text":"hé😊"}\r\n{"next":true}\n');
    for (const byte of frame) {
      peer.input.write(Buffer.from([byte]));
    }
    expect(peer.received).toEqual([{ text: 'hé😊' }, { next: true }]);
    peer.wire.close();
  });
  it.each([Buffer.from([0xff, 10]), Buffer.from('{bad}\n'), Buffer.from('\n')])(
    'rejects invalid frame bytes %j',
    async (frame) => {
      const peer = open();
      peer.input.write(frame);
      await peer.wire.closed;
      expect(peer.received).toEqual([]);
    },
  );
  it('accepts a frame at exactly the byte boundary', () => {
    const peer = open(4);
    peer.input.write('null\n');
    expect(peer.received).toEqual([null]);
    peer.wire.close();
  });
  it('rejects oversized fragmented frames without a newline', async () => {
    const peer = open(4);
    peer.input.write('1234');
    peer.input.write('5');
    await peer.wire.closed;
  });
  it('rejects oversized outgoing frames and nonportable payloads', () => {
    const first = open(4);
    first.wire.send({ text: 'too large' });
    expect(first.wire.ended).toBe(true);
    const second = open();
    second.wire.send({ callback: () => {} });
    expect(second.wire.ended).toBe(true);
  });
  it('can refuse an oversized outgoing frame without writing or closing', () => {
    const peer = open(4);
    expect(peer.wire.trySend('éé')).toBe(false);
    expect(peer.wire.ended).toBe(false);
    expect(peer.wire.trySend(null)).toBe(true);
    expect(peer.wire.ended).toBe(false);
    peer.wire.close();
  });
  it('makes close idempotent and owns stream destruction by default', async () => {
    const peer = open();
    peer.wire.close();
    peer.wire.close();
    await peer.wire.closed;
    expect(peer.input.destroyed).toBe(true);
    expect(peer.output.destroyed).toBe(true);
  });
  it('leaves unowned process-like streams intact and removes its data listener', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const wire = new Wire(input, output, limitsFor(), false);
    wire.close();
    await wire.closed;
    expect(input.destroyed).toBe(false);
    expect(output.destroyed).toBe(false);
    expect(input.listenerCount('data')).toBe(0);
    input.destroy();
    output.destroy();
  });
  it('closes on writable errors without uncaught errors', async () => {
    const input = new PassThrough();
    const output = new Writable({
      write: (_chunk, _encoding, callback) => callback(new Error('lost peer')),
    });
    const wire = new Wire(input, output, limitsFor());
    wire.send({ message: 'x' });
    await wire.closed;
  });
});
