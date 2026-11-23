import { CLOSE, DATA, RESIZE, type HerdrClient } from './herdrClient';

export interface TerminalStreamCallbacks {
  onData: (data: Uint8Array) => void;
  onExit: (code: number | null) => void;
  onError: (err: string) => void;
}

/** This view's colors, which herdr-core answers a program's color queries with (`#rrggbb`). */
export interface Display {
  bg?: string;
  fg?: string;
}

/** Reattaches after a dropped stream this many times (0.5 s, 1 s, 2 s…) before giving up. */
const MAX_RETRIES = 5;

/** Full reset before each first paint: a reattach repaints the screen and its history again. */
const RESET = new TextEncoder().encode('\x1bc');

/**
 * One terminal, streamed from herdr-core: `terminal.attach` opens a channel that carries a first paint
 * (screen, history, modes), then the program's output; keys go back as DATA and size as RESIZE.
 * Attaching makes this view the terminal's active viewer, so it takes this view's size until another
 * viewer (Herdr's window) types, resizes or gains focus.
 */
export class TerminalStream {
  private channel: number | null = null;
  private isClosed = false;
  private cols = 80;
  private rows = 24;
  private retries = 0;
  private retryTimer: number | null = null;
  /** Input typed while (re)attaching waits for the stream rather than vanishing. */
  private pending: Uint8Array[] = [];

  constructor(
    private client: HerdrClient,
    private terminal: string,
    private callbacks: TerminalStreamCallbacks,
    private display: Display = {}
  ) {}

  get isRunning(): boolean {
    return this.channel !== null && !this.isClosed;
  }

  start(cols: number, rows: number) {
    if (this.isClosed) return;
    this.cols = cols;
    this.rows = rows;
    void this.connect();
  }

  private async connect() {
    let channel: number;
    try {
      const res = await this.client.call<{ channel: number; terminal: { turn?: number; labels?: Record<string, string> } }>('terminal.attach', {
        terminal: this.terminal,
        cols: Math.max(10, this.cols),
        rows: Math.max(5, this.rows),
        history: 1000,
        display: this.display,
        resumed: this.retries > 0
      });
      channel = res.channel;
      // Seen here, as Herdr marks the terminal it shows: its finished turn is no longer `done`.
      const turn = res.terminal.turn;
      if (typeof turn === 'number' && res.terminal.labels?.['herdr.seen'] !== `${turn}`) {
        this.client.call('terminal.label', { terminal: this.terminal, labels: { 'herdr.seen': `${turn}` } }).catch(() => {});
      }
    } catch (err) {
      return this.dropped((err as Error).message);
    }
    if (this.isClosed) return this.client.forget(channel);
    this.channel = channel;
    let first = true;
    this.client.listen(channel, (kind, payload) => {
      if (kind === CLOSE) {
        this.client.forget(channel, false);
        this.channel = null;
        const reason = closeReason(payload);
        if (reason.exited) {
          this.isClosed = true;
          return this.callbacks.onExit(reason.code);
        }
        return this.dropped(reason.text);
      }
      if (kind !== DATA) return;
      if (first) {
        first = false;
        this.retries = 0;
        this.callbacks.onData(RESET);
      }
      this.callbacks.onData(payload);
    });
    for (const p of this.pending.splice(0)) this.client.send(channel, DATA, p);
  }

  /** A blip (herdr-core restarting, a slow reply): reattach quietly a few times. */
  private dropped(why: string) {
    if (this.isClosed) return;
    if (this.retries >= MAX_RETRIES) {
      this.isClosed = true;
      return this.callbacks.onError(why);
    }
    this.retryTimer = window.setTimeout(() => void this.connect(), 500 * 2 ** this.retries++);
  }

  sendInput(data: string | Uint8Array) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    if (this.channel === null) this.pending.push(bytes);
    else this.client.send(this.channel, DATA, bytes);
  }

  resize(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    if (this.channel === null) return;
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint16(0, Math.max(10, cols), true);
    new DataView(b.buffer).setUint16(2, Math.max(5, rows), true);
    this.client.send(this.channel, RESIZE, b);
  }

  close() {
    this.isClosed = true;
    if (this.retryTimer) window.clearTimeout(this.retryTimer);
    if (this.channel !== null) this.client.forget(this.channel);
    this.channel = null;
  }
}

/** A CLOSE frame's reason: `{"reason":"exited","exit_code":0}` when the program ended. */
function closeReason(payload: Uint8Array): { exited: boolean; code: number | null; text: string } {
  const text = new TextDecoder().decode(payload);
  try {
    const r = JSON.parse(text) as { reason?: string; exit_code?: number | null };
    return { exited: r.reason === 'exited', code: r.exit_code ?? null, text: r.reason || 'stream closed' };
  } catch {
    return { exited: false, code: null, text: text || 'stream closed' };
  }
}
