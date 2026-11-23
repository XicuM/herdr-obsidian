// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { EventEmitter } from 'events';
import { buildSnapshot, statusOf, HerdrClient, CLOSE, CREDIT, DATA } from '../src/herdrClient';

/** A stand-in for `herdr-core connect`: records what the client writes, and replies on request. */
class FakeCore extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  written: Uint8Array[] = [];
  killed = false;
  stdin = { write: (b: Uint8Array | string) => this.written.push(typeof b === 'string' ? new TextEncoder().encode(b) : b) };
  kill() {
    this.killed = true;
    this.emit('exit');
  }
  out(bytes: Uint8Array | string) {
    this.stdout.emit('data', typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes);
  }
  /** The frames written after hello, decoded. */
  frames() {
    return this.written.slice(1).map((f) => {
      const v = new DataView(f.buffer, f.byteOffset);
      return { channel: v.getUint32(0, true), kind: f[4], payload: f.subarray(9) };
    });
  }
  calls() {
    return this.frames().filter((f) => f.channel === 0).map((f) => JSON.parse(new TextDecoder().decode(f.payload)) as { id: number; method: string; params: Record<string, unknown> });
  }
}

let cores: FakeCore[] = [];
vi.mock('child_process', () => {
  const spawn = () => {
    const c = new FakeCore();
    cores.push(c);
    return c;
  };
  return { spawn, default: { spawn } };
});

function frame(channel: number, kind: number, payload: Uint8Array | string): Uint8Array {
  const p = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
  const f = new Uint8Array(9 + p.length);
  const v = new DataView(f.buffer);
  v.setUint32(0, channel, true);
  v.setUint8(4, kind);
  v.setUint32(5, p.length, true);
  f.set(p, 9);
  return f;
}
const reply = (id: number, result: unknown) => frame(0, DATA, JSON.stringify({ jsonrpc: '2.0', id, result }));
const tick = () => new Promise((r) => setTimeout(r, 0));

/** A client past hello, with its fake core. */
async function connected() {
  const client = new HerdrClient();
  const before = cores.length;
  const pending = client.call('server.status');
  await vi.waitFor(() => expect(cores.length).toBe(before + 1));
  const core = cores.at(-1)!;
  core.out('{"jsonrpc":"2.0","id":0,"result":{"framed":true}}\n');
  await tick();
  core.out(reply(1, { ok: true }));
  await pending;
  return { client, core };
}

beforeEach(() => {
  cores = [];
});

describe('statusOf', () => {
  it("is herdr-core's state, with error as blocked and an unseen finished turn as done", () => {
    expect(statusOf({ address: 't1' })).toBe('unknown');
    expect(statusOf({ address: 't1', status: { state: 'working' } })).toBe('working');
    expect(statusOf({ address: 't1', status: { state: 'error' } })).toBe('blocked');
    expect(statusOf({ address: 't1', status: { state: 'idle' }, turn: 3, labels: { 'herdr.seen': '2' } })).toBe('done');
    expect(statusOf({ address: 't1', status: { state: 'idle' }, turn: 3, labels: { 'herdr.seen': '3' } })).toBe('idle');
  });
});

describe('buildSnapshot', () => {
  it("maps Herdr's spaces and tabs, and the terminals in each tab's layout", () => {
    const layout = {
      spaces: [{
        id: 's1', name: '', folder: '/home/u/vault',
        tabs: [
          { id: 'tb1', name: 'notes', root: { children: [{ content: { terminal: 't1' } }, { children: [{ content: { terminal: 't2' } }] }] } },
          { id: 'tb2', root: { content: {} } }
        ]
      }]
    };
    const snap = buildSnapshot(layout, [
      { address: 't1', cwd: '/home/u/vault', foreground: { cwd: '/home/u/vault/sub', name: 'claude' }, status: { app: 'claude', state: 'working' } },
      { address: 't2', cwd: '/home/u/vault', status: { app: 'pi-coding-agent', state: 'idle' } }
    ]);
    expect(snap.workspaces).toEqual([{ workspace_id: 's1', label: 'vault', folder: '/home/u/vault' }]);
    expect(snap.tabs).toEqual([{ tab_id: 'tb1', workspace_id: 's1', label: 'notes' }, { tab_id: 'tb2', workspace_id: 's1', label: '' }]);
    expect(snap.panes).toEqual([
      { pane_id: 't1', tab_id: 'tb1', workspace_id: 's1', cwd: '/home/u/vault/sub', agent: 'claude', agent_status: 'working' },
      { pane_id: 't2', tab_id: 'tb1', workspace_id: 's1', cwd: '/home/u/vault', agent: 'pi', agent_status: 'idle' }
    ]);
  });

  it('tolerates no layout (Herdr never opened)', () => {
    expect(buildSnapshot(null, [])).toEqual({ workspaces: [], tabs: [], panes: [] });
  });
});

describe('HerdrClient', () => {
  it('says hello in plain JSON, then calls in frames on channel 0', async () => {
    const { core } = await connected();
    expect(JSON.parse(new TextDecoder().decode(core.written[0]))).toMatchObject({ method: 'hello', params: { framed: true } });
    expect(core.calls()[0]).toMatchObject({ id: 1, method: 'server.status' });
  });

  it('reassembles frames split across reads, and rejects calls with the error message', async () => {
    const { client, core } = await connected();
    const a = client.call('terminal.get', { terminal: 't1' });
    const b = client.call('terminal.get', { terminal: 'nope' });
    await tick();
    const both = new Uint8Array([...reply(2, { address: 't1' }), ...frame(0, DATA, JSON.stringify({ jsonrpc: '2.0', id: 3, error: { message: 'not_found' } }))]);
    core.out(both.subarray(0, 5));
    core.out(both.subarray(5));
    expect(await a).toEqual({ address: 't1' });
    await expect(b).rejects.toThrow('not_found');
  });

  it('hands stream frames to their listener, early ones too, and credits the bytes taken', async () => {
    const { client, core } = await connected();
    core.out(frame(5, DATA, 'early'));
    const got: string[] = [];
    client.listen(5, (kind, p) => got.push(`${kind}:${new TextDecoder().decode(p)}`));
    core.out(frame(5, DATA, 'late'));
    expect(got).toEqual(['0:early', '0:late']);
    const credits = core.frames().filter((f) => f.kind === CREDIT);
    expect(credits.map((f) => new DataView(f.payload.buffer, f.payload.byteOffset).getUint32(0, true))).toEqual([5, 4]);
  });

  it('runs Herdr app commands through herdr-core and decodes their answer', async () => {
    const { client, core } = await connected();
    const tab = client.createTab('s1', 'claude', '/v', ['claude']);
    await tick();
    expect(core.calls().at(-1)).toMatchObject({
      method: 'machine.exec',
      params: { argv: ['herdr-app', 'do', 'tab.new', JSON.stringify({ space: 's1', name: 'claude', folder: '/v', focus: false, argv: ['claude'] })] }
    });
    core.out(reply(2, { code: 0, stdout: btoa('{"space":"s1","tab":"tb9","terminal":"t9"}') }));
    expect(await tab).toEqual({ tab_id: 'tb9', pane_id: 't9' });
  });

  it("says when Herdr's window is closed", async () => {
    const { client, core } = await connected();
    const closing = client.closeTab('tb1');
    await tick();
    core.out(reply(2, { code: 1, stderr: btoa('error: no Herdr window is running') }));
    await expect(closing).rejects.toThrow('open Herdr');
  });

  it('on a drop, fails pending calls and closes streams; the next call reconnects', async () => {
    const { client, core } = await connected();
    const closed = vi.fn();
    client.listen(7, closed);
    const pending = client.call('terminal.list');
    await tick();
    core.emit('exit');
    await expect(pending).rejects.toThrow();
    expect(closed).toHaveBeenCalledWith(CLOSE, expect.any(Uint8Array));
    void client.call('terminal.list').catch(() => {});
    await vi.waitFor(() => expect(cores).toHaveLength(2));
  });

  it('subscribes to events and reports changes, not heartbeats; close ends it for good', async () => {
    const { client, core } = await connected();
    const onChange = vi.fn();
    client.subscribe(onChange);
    await tick();
    core.out(reply(2, { channel: 3, seq: 1, terminals: [] }));
    await tick();
    expect(onChange).toHaveBeenCalledTimes(1);
    core.out(frame(3, DATA, '{"method":"heartbeat"}\n{"method":"event","params":{"type":"st'));
    expect(onChange).toHaveBeenCalledTimes(1);
    core.out(frame(3, DATA, 'atus"}}\n'));
    expect(onChange).toHaveBeenCalledTimes(2);
    client.close();
    expect(core.killed).toBe(true);
    await expect(client.call('terminal.list')).rejects.toThrow('closed');
  });
});
