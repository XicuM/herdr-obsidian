import { spawn } from 'child_process';

export type AgentStatus = 'idle' | 'working' | 'blocked' | 'done' | 'unknown';

export const HARNESS_KINDS = [
  'agy',
  'amp',
  'claude',
  'codex',
  'copilot',
  'cursor',
  'devin',
  'gemini',
  'grok',
  'kimi',
  'kiro',
  'maki',
  'opencode',
  'pi',
  'qwen'
] as const;
export type HarnessKind = (typeof HARNESS_KINDS)[number];

/** The command that starts an agent, where it isn't the agent's own name. */
export const AGENT_COMMANDS: Partial<Record<string, string>> = { cursor: 'cursor-agent', kiro: 'kiro-cli' };

/** A Herdr space. */
export interface Workspace {
  workspace_id: string;
  label: string;
  folder: string;
}

export interface Tab {
  tab_id: string;
  workspace_id: string;
  label: string;
}

/** A terminal in a tab; its id is the terminal's herdr-core address (`t7`). */
export interface Pane {
  pane_id: string;
  tab_id: string;
  workspace_id: string;
  cwd: string;
  agent?: string;
  agent_status: AgentStatus;
}

export interface Snapshot {
  workspaces: Workspace[];
  tabs: Tab[];
  panes: Pane[];
}

/** Frame kinds on a stream channel. */
export const DATA = 0, CREDIT = 1, CLOSE = 2, RESIZE = 3;

export type FrameHandler = (kind: number, payload: Uint8Array) => void;

/** herdr-core's own way to reach itself: it may not be on the PATH Obsidian was started with. */
const CONNECT = 'p=$(command -v herdr-core) || p=$HOME/.local/bin/herdr-core; '
  + '[ -x "$p" ] || { echo "herdr-core is not installed" >&2; exit 127; }; exec "$p" connect';

interface HcTerminal {
  address: string;
  cwd?: string;
  foreground?: { cwd?: string; name?: string } | null;
  status?: { app?: string; state?: string } | null;
  labels?: Record<string, string>;
  turn?: number;
}

interface LayoutNode {
  content?: { terminal?: string };
  children?: LayoutNode[];
}

/** A terminal's status as Herdr shows it: `error` needs you, and a turn not yet viewed is `done`. */
export function statusOf(t: HcTerminal): AgentStatus {
  const state = t.status?.state;
  if (state === 'idle' && typeof t.turn === 'number') {
    const seen = Number(t.labels?.['herdr.seen']);
    if (!Number.isNaN(seen) && t.turn > seen) return 'done';
  }
  if (!state) return 'unknown';
  return state === 'error' ? 'blocked' : (state as AgentStatus);
}

function terminalsOf(node: LayoutNode | undefined): string[] {
  if (!node) return [];
  return [...(node.content?.terminal ? [node.content.terminal] : []), ...(node.children ?? []).flatMap(terminalsOf)];
}

/** The snapshot of Herdr's layout (`doc.get herdr-app`) and herdr-core's terminals (`terminal.list`). */
export function buildSnapshot(layout: { spaces?: { id: string; name?: string; folder: string; tabs?: { id: string; name?: string; root?: LayoutNode }[] }[] } | null, terminals: HcTerminal[]): Snapshot {
  const byAddress = new Map(terminals.map((t) => [t.address, t]));
  const snap: Snapshot = { workspaces: [], tabs: [], panes: [] };
  for (const s of layout?.spaces ?? []) {
    snap.workspaces.push({ workspace_id: s.id, label: s.name || s.folder.split('/').pop() || s.folder, folder: s.folder });
    for (const tab of s.tabs ?? []) {
      snap.tabs.push({ tab_id: tab.id, workspace_id: s.id, label: tab.name || '' });
      for (const address of terminalsOf(tab.root)) {
        const t = byAddress.get(address);
        if (!t) continue;
        const app = t.status ? t.status.app || t.foreground?.name || '' : '';
        snap.panes.push({
          pane_id: address,
          tab_id: tab.id,
          workspace_id: s.id,
          cwd: t.foreground?.cwd || t.cwd || '',
          agent: app.split('-')[0] || undefined,
          agent_status: statusOf(t)
        });
      }
    }
  }
  return snap;
}

/**
 * herdr-core on this machine, through `herdr-core connect` in framed mode: JSON-RPC on channel 0, and
 * each terminal stream or event subscription on a channel of its own. Every frame is
 * `[channel u32 LE][kind u8][len u32 LE][payload]`. Connects on first use and after a drop.
 */
export class HerdrClient {
  private proc: ReturnType<typeof spawn> | null = null;
  private ready: Promise<void> | null = null;
  private calls = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private streams = new Map<number, FrameHandler>();
  /** Frames for a channel nobody listens to yet: they can come with the reply that opens it. */
  private early = new Map<number, [number, Uint8Array][]>();
  private gone = new Set<number>();
  private nextId = 0;
  private buf = new Uint8Array(0);
  private framed = false;
  private closed = false;

  /** Starts `herdr-core connect` and says hello; shared by every call until the connection drops. */
  private connect(): Promise<void> {
    if (this.ready !== null) return this.ready;
    if (this.closed) return Promise.reject(new Error('closed'));
    return (this.ready = this.start());
  }

  private async start(): Promise<void> {
    const proc = spawn('/bin/sh', ['-c', CONNECT]);
    this.proc = proc;
    this.buf = new Uint8Array(0);
    this.framed = false;
    let stderr = '';
    proc.stderr?.on('data', (d: Uint8Array) => (stderr += text(d)));
    proc.stdout?.on('data', (d: Uint8Array) => this.read(d));
    const drop = (why: string) => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.ready = null;
      this.drop(why || stderr.trim() || 'herdr-core closed the connection');
    };
    proc.on('error', (e) => drop(e.message));
    proc.on('exit', () => drop(''));
    await new Promise<void>((resolve, reject) => {
      this.calls.set(0, { resolve: () => resolve(), reject });
      proc.stdin?.write(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'hello', params: { generation: 1, framed: true } }) + '\n');
    });
  }

  private read(chunk: Uint8Array) {
    const all = new Uint8Array(this.buf.length + chunk.length);
    all.set(this.buf);
    all.set(chunk, this.buf.length);
    this.buf = all;
    if (!this.framed) {
      const nl = this.buf.indexOf(10);
      if (nl < 0) return;
      this.framed = true;
      this.message(text(this.buf.subarray(0, nl)));
      this.buf = this.buf.subarray(nl + 1);
    }
    while (this.buf.length >= 9) {
      const head = new DataView(this.buf.buffer, this.buf.byteOffset, 9);
      const len = head.getUint32(5, true);
      if (this.buf.length < 9 + len) break;
      const channel = head.getUint32(0, true);
      const kind = this.buf[4];
      const payload = this.buf.subarray(9, 9 + len);
      this.buf = this.buf.subarray(9 + len);
      if (channel === 0) {
        this.message(text(payload));
        continue;
      }
      // Every byte taken lets the core send more.
      if (kind === DATA) this.send(channel, CREDIT, u32(payload.length));
      const on = this.streams.get(channel);
      if (on) on(kind, payload);
      else if (!this.gone.has(channel)) this.early.set(channel, [...(this.early.get(channel) ?? []), [kind, payload]]);
    }
  }

  private message(text: string) {
    let msg: { id?: number; result?: unknown; error?: { message?: string } };
    try {
      msg = JSON.parse(text) as typeof msg;
    } catch {
      return;
    }
    const id = msg.id;
    const c = id === undefined ? undefined : this.calls.get(id);
    if (id === undefined || !c) return;
    this.calls.delete(id);
    if (msg.error) c.reject(new Error(msg.error.message || 'herdr-core error'));
    else c.resolve(msg.result);
  }

  private drop(why: string) {
    for (const c of this.calls.values()) c.reject(new Error(why));
    this.calls.clear();
    const streams = [...this.streams.values()];
    this.streams.clear();
    this.early.clear();
    this.gone.clear();
    for (const s of streams) s(CLOSE, new Uint8Array());
  }

  send(channel: number, kind: number, payload: Uint8Array) {
    const frame = new Uint8Array(9 + payload.length);
    const head = new DataView(frame.buffer);
    head.setUint32(0, channel, true);
    head.setUint8(4, kind);
    head.setUint32(5, payload.length, true);
    frame.set(payload, 9);
    this.proc?.stdin?.write(frame);
  }

  /** One herdr-core API call (`rpc.discover` lists them). */
  async call<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    await this.connect();
    // Dropped between connecting and now: nothing would ever answer.
    if (!this.proc) throw new Error('herdr-core closed the connection');
    const id = ++this.nextId;
    return new Promise<T>((resolve, reject) => {
      this.calls.set(id, { resolve: (v) => resolve(v as T), reject });
      this.send(0, DATA, new TextEncoder().encode(JSON.stringify({ jsonrpc: '2.0', id, method, params })));
    });
  }

  /** Takes [channel]'s frames until it closes; a CLOSE frame also comes when the connection drops. */
  listen(channel: number, onFrame: FrameHandler) {
    this.streams.set(channel, onFrame);
    for (const [kind, payload] of this.early.get(channel) ?? []) onFrame(kind, payload);
    this.early.delete(channel);
  }

  /** Lets go of [channel], telling the core unless it already closed. */
  forget(channel: number, tell = true) {
    if (tell) this.send(channel, CLOSE, new Uint8Array());
    this.streams.delete(channel);
    this.early.delete(channel);
    this.gone.add(channel);
  }

  /** A Herdr app command (`herdr-app commands`), run through herdr-core. Needs Herdr's window open. */
  async app<T = Record<string, string>>(command: string, args: Record<string, unknown>): Promise<T> {
    const res = await this.call<{ code: number; stdout?: string; stderr?: string }>('machine.exec', {
      argv: ['herdr-app', 'do', command, JSON.stringify(args)],
      timeout: 20
    });
    const out = text(Uint8Array.from(atob(res.stdout ?? ''), (c) => c.charCodeAt(0))).trim();
    const err = text(Uint8Array.from(atob(res.stderr ?? ''), (c) => c.charCodeAt(0))).trim();
    if (res.code !== 0) {
      if (err.includes('no Herdr window')) throw new Error('open Herdr to change its spaces and tabs');
      throw new Error(out || err || `herdr-app ${command} failed`);
    }
    try {
      return (out ? JSON.parse(out) : {}) as T;
    } catch {
      return {} as T;
    }
  }

  async snapshot(): Promise<Snapshot> {
    const [doc, list] = await Promise.all([
      this.call<{ value: Parameters<typeof buildSnapshot>[0] }>('doc.get', { name: 'herdr-app' }),
      this.call<{ terminals: HcTerminal[] }>('terminal.list')
    ]);
    return buildSnapshot(doc.value, list.terminals);
  }

  async createWorkspace(folder: string, label: string): Promise<{ workspace: { workspace_id: string } }> {
    const res = await this.app('space.new', { folder, name: label, focus: false });
    return { workspace: { workspace_id: res.space } };
  }

  /** A tab in [workspaceId] running [argv] (the shell when absent) in [folder]. */
  async createTab(workspaceId: string, name: string, folder: string, argv?: string[]): Promise<{ tab_id: string; pane_id: string }> {
    const res = await this.app('tab.new', { space: workspaceId, name, folder, focus: false, ...(argv ? { argv } : {}) });
    return { tab_id: res.tab, pane_id: res.terminal };
  }

  async focusTab(tabId: string): Promise<void> {
    await this.app('tab.select', { id: tabId });
  }

  async focusWorkspace(workspaceId: string): Promise<void> {
    await this.app('space.select', { id: workspaceId });
  }

  async closeTab(tabId: string): Promise<void> {
    await this.app('tab.close', { id: tabId, confirmed: true });
  }

  async renameTab(tabId: string, name: string): Promise<void> {
    await this.app('tab.rename', { id: tabId, name });
  }

  /**
   * Calls [onChange] on every change to herdr-core's terminals or Herdr's layout; resubscribes after a
   * drop, backing off up to a minute. Returns the unsubscribe.
   */
  subscribe(onChange: () => void): () => void {
    let stopped = false;
    let channel: number | null = null;
    let timer = 0;
    let delay = 1000;
    const retry = () => {
      channel = null;
      if (stopped) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void start(), delay);
      delay = Math.min(delay * 2, 60000);
    };
    const start = async () => {
      try {
        const res = await this.call<{ channel: number }>('events.subscribe');
        if (stopped) return this.forget(res.channel);
        channel = res.channel;
        delay = 1000;
        let partial = '';
        const decoder = new TextDecoder();
        this.listen(res.channel, (kind, payload) => {
          if (kind === CLOSE) return retry();
          if (kind !== DATA) return;
          const lines = (partial + decoder.decode(payload, { stream: true })).split('\n');
          partial = lines.pop() ?? '';
          if (lines.some((l) => l && (JSON.parse(l) as { method?: string }).method !== 'heartbeat')) onChange();
        });
        onChange();
      } catch {
        retry();
      }
    };
    void start();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      if (channel !== null) this.forget(channel);
    };
  }

  /** Ends the connection for good: nothing reconnects after this. */
  close() {
    this.closed = true;
    const proc = this.proc;
    this.proc = null;
    this.ready = null;
    this.drop('closed');
    proc?.kill();
  }
}

export function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}

function text(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}
