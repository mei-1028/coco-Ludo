import type { ClientWsMessage, ServerWsEvent } from '@ludo/protocol';

export type WsConnectionState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed' | 'kicked';

export interface WsClientCallbacks {
  onStateChange?: (state: WsConnectionState) => void;
  onEvent?: (event: ServerWsEvent) => void;
  onKicked?: (reason: string) => void;
}

const BACKOFF_MS = [1000, 2000, 4000, 8000] as const;

export class LudoWsClient {
  private ws: WebSocket | null = null;
  private roomCode = '';
  private lastConfirmedVersion = 0;
  private state: WsConnectionState = 'idle';
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private manualClose = false;
  private kicked = false;
  private readonly callbacks: WsClientCallbacks;

  constructor(callbacks: WsClientCallbacks) {
    this.callbacks = callbacks;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.handleVisibility);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this.handleOnline);
    }
  }

  connect(roomCode: string, lastConfirmedVersion = 0): void {
    this.roomCode = roomCode.trim().toUpperCase();
    this.lastConfirmedVersion = lastConfirmedVersion;
    this.manualClose = false;
    this.kicked = false;
    this.attempt = 0;
    this.openSocket();
  }

  setLastVersion(version: number): void {
    if (version > this.lastConfirmedVersion) {
      this.lastConfirmedVersion = version;
    }
  }

  send(msg: ClientWsMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  disconnect(): void {
    this.manualClose = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'client-disconnect');
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.setState('closed');
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.handleVisibility);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.handleOnline);
    }
  }

  private setState(next: WsConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private buildWsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const query = this.roomCode ? `?room=${encodeURIComponent(this.roomCode)}` : '';
    return `${proto}//${window.location.host}/ws${query}`;
  }

  private openSocket(): void {
    this.clearTimers();
    if (this.manualClose || this.kicked || !this.roomCode) return;

    this.setState(this.attempt === 0 ? 'connecting' : 'reconnecting');
    const ws = new WebSocket(this.buildWsUrl());
    this.ws = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.setState('open');
      this.send({
        type: 'resume',
        roomCode: this.roomCode,
        lastVersion: this.lastConfirmedVersion,
        lastConfirmedVersion: this.lastConfirmedVersion,
      });
      this.pingTimer = setInterval(() => {
        this.send({ type: 'ping', clientTime: Date.now() });
      }, 15_000);
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const parsed = JSON.parse(ev.data) as ServerWsEvent;
        if (typeof parsed.version === 'number') {
          this.setLastVersion(parsed.version);
        }
        if (parsed.type === 'kicked') {
          this.kicked = true;
          this.clearTimers();
          this.setState('kicked');
          this.callbacks.onKicked?.(parsed.reason || '已在其他页面继续');
          return;
        }
        this.callbacks.onEvent?.(parsed);
      } catch {
        // Ignore malformed server frame
      }
    };

    ws.onclose = () => {
      this.clearTimers();
      if (this.ws === ws) this.ws = null;
      if (this.manualClose || this.kicked) return;
      this.scheduleReconnect();
    };

    ws.onerror = () => {
      // onclose will trigger reconnect
    };
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.kicked) return;
    this.setState('reconnecting');
    const base = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)] ?? 8000;
    const jitter = Math.floor(Math.random() * 450);
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.openSocket();
    }, base + jitter);
  }

  private handleVisibility = (): void => {
    if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
    if (this.manualClose || this.kicked || !this.roomCode) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.attempt = 0;
      this.openSocket();
    } else {
      this.send({
        type: 'resume',
        roomCode: this.roomCode,
        lastVersion: this.lastConfirmedVersion,
        lastConfirmedVersion: this.lastConfirmedVersion,
      });
    }
  };

  private handleOnline = (): void => {
    if (this.manualClose || this.kicked || !this.roomCode) return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.attempt = 0;
      this.openSocket();
    }
  };
}
