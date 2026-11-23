// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { TerminalStream } from '../src/terminalStream';
import { CLOSE, DATA, RESIZE } from '../src/herdrClient';

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);

let client: any;
let listeners: Map<number, (kind: number, p: Uint8Array) => void>;
let sent: { channel: number; kind: number; payload: Uint8Array }[];
let cb: { onData: any; onExit: any; onError: any };

beforeEach(() => {
  listeners = new Map();
  sent = [];
  let channel = 0;
  client = {
    call: vi.fn(async (method: string) => (method === 'terminal.attach' ? { channel: ++channel, terminal: { turn: 2, labels: { 'herdr.seen': '1' } } } : {})),
    listen: (ch: number, f: any) => listeners.set(ch, f),
    send: (ch: number, kind: number, payload: Uint8Array) => sent.push({ channel: ch, kind, payload }),
    forget: vi.fn()
  };
  cb = { onData: vi.fn(), onExit: vi.fn(), onError: vi.fn() };
});
afterEach(() => vi.useRealTimers());

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('TerminalStream', () => {
  it('attaches with its size, history and colors, and marks the turn seen', async () => {
    const s = new TerminalStream(client, 't7', cb, { bg: '#ffffff', fg: '#000000' });
    s.start(100, 30);
    await flush();
    expect(client.call).toHaveBeenCalledWith('terminal.attach', {
      terminal: 't7', cols: 100, rows: 30, history: 1000, display: { bg: '#ffffff', fg: '#000000' }, resumed: false
    });
    expect(client.call).toHaveBeenCalledWith('terminal.label', { terminal: 't7', labels: { 'herdr.seen': '2' } });
    expect(s.isRunning).toBe(true);
  });

  it('resets before the first paint, then passes output through', async () => {
    const s = new TerminalStream(client, 't7', cb);
    s.start(80, 24);
    await flush();
    listeners.get(1)!(DATA, enc('paint'));
    listeners.get(1)!(DATA, enc('more'));
    expect(cb.onData.mock.calls.map(([b]: [Uint8Array]) => dec(b))).toEqual(['\x1bc', 'paint', 'more']);
  });

  it('holds input typed while attaching, then sends keys and size on the channel', async () => {
    const s = new TerminalStream(client, 't7', cb);
    s.start(80, 24);
    s.sendInput('early');
    await flush();
    s.sendInput('ls\r');
    s.resize(120, 40);
    expect(sent.slice(0, 2).map((f) => [f.channel, f.kind, dec(f.payload)])).toEqual([[1, DATA, 'early'], [1, DATA, 'ls\r']]);
    const size = new DataView(sent[2].payload.buffer);
    expect([sent[2].kind, size.getUint16(0, true), size.getUint16(2, true)]).toEqual([RESIZE, 120, 40]);
  });

  it('ends when the program exits', async () => {
    const s = new TerminalStream(client, 't7', cb);
    s.start(80, 24);
    await flush();
    listeners.get(1)!(CLOSE, enc('{"reason":"exited","exit_code":3}'));
    expect(cb.onExit).toHaveBeenCalledWith(3);
    expect(s.isRunning).toBe(false);
  });

  it('reattaches after a drop, as resumed, and gives up after a few failures', async () => {
    vi.useFakeTimers();
    const s = new TerminalStream(client, 't7', cb);
    s.start(80, 24);
    await vi.advanceTimersByTimeAsync(0);
    listeners.get(1)!(CLOSE, new Uint8Array());
    await vi.advanceTimersByTimeAsync(500);
    expect(client.call).toHaveBeenCalledWith('terminal.attach', expect.objectContaining({ resumed: true }));
    client.call.mockRejectedValue(new Error('unavailable'));
    listeners.get(2)!(CLOSE, new Uint8Array());
    await vi.advanceTimersByTimeAsync(60000);
    expect(cb.onError).toHaveBeenCalledWith('unavailable');
  });

  it('close lets go of the channel', async () => {
    const s = new TerminalStream(client, 't7', cb);
    s.start(80, 24);
    await flush();
    s.close();
    expect(client.forget).toHaveBeenCalledWith(1);
    expect(s.isRunning).toBe(false);
  });
});
