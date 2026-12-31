import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerWsEvent } from '@ludo/protocol';
import { createApp } from '../app.js';
import { LudoDatabase } from '../db.js';
import type { ServerTimersConfig } from '../config.js';
import type { RoomManagerOptions } from '../roomManager.js';

const BASE_ORIGIN = 'http://localhost';

function makeTimers(partial: Partial<ServerTimersConfig> = {}): ServerTimersConfig {
  return {
    autoRollMs: 60_000,
    turnTimeoutMs: 60_000,
    disconnectTakeoverMs: 60_000,
    abandonMs: 600_000,
    lobbyIdleMs: 900_000,
    settlementIdleMs: 600_000,
    pingIntervalMs: 10_000,
    pingTimeoutMs: 30_000,
    botActionDelayMs: 80,
    tickIntervalMs: 30,
    ...partial,
  };
}

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  while (cleanups.length) {
    const fn = cleanups.pop()!;
    try {
      await fn();
    } catch {
      // ignore cleanup errors
    }
  }
});

async function startTestServer(options: {
  dbPath?: string;
  timers?: Partial<ServerTimersConfig>;
  roomManagerOptions?: RoomManagerOptions;
  allowedOrigins?: Set<string>;
} = {}) {
  const app = await createApp({
    dbPath: options.dbPath ?? ':memory:',
    webDistDir: null,
    allowedOrigins: options.allowedOrigins ?? new Set<string>(),
    timers: makeTimers(options.timers),
    ...(options.roomManagerOptions ? { roomManagerOptions: options.roomManagerOptions } : {}),
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}`;
  cleanups.push(async () => {
    await app.close();
  });
  return { app, baseUrl, wsUrl, port };
}

class TestClient {
  cookie = '';
  csrf = '';
  playerId = '';
  nickname: string;

  constructor(nickname: string) {
    this.nickname = nickname;
  }

  async req(baseUrl: string, path: string, options: { method?: string; body?: unknown; origin?: string; csrf?: string } = {}) {
    const method = options.method ?? 'GET';
    const headers: Record<string, string> = {};
    if (this.cookie) headers.cookie = this.cookie;
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    headers.origin = options.origin ?? new URL(baseUrl).origin;
    const csrf = options.csrf !== undefined ? options.csrf : this.csrf;
    if (csrf && method !== 'GET') headers['x-ludo-csrf'] = csrf;
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
    for (const sc of res.headers.getSetCookie()) {
      const pair = sc.split(';')[0]!;
      if (pair.startsWith('ludo_sid=')) this.cookie = pair;
    }
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  }

  async session(baseUrl: string, nickname = this.nickname) {
    const res = await this.req(baseUrl, '/api/session', { method: 'POST', body: { nickname } });
    expect(res.status).toBe(200);
    this.nickname = nickname;
    this.playerId = String(res.json!.playerId);
    this.csrf = String(res.json!.csrfToken);
    return res.json!;
  }

  openWs(wsUrl: string, roomCode?: string): Promise<WsHandle> {
    return new Promise((resolve, reject) => {
      const qs = roomCode ? `?room=${encodeURIComponent(roomCode)}` : '';
      const realWs = new WebSocket(`${wsUrl}/ws${qs}`, {
        headers: {
          ...(this.cookie ? { cookie: this.cookie } : {}),
          origin: wsUrl.replace('ws://', 'http://'),
        },
      });
      const events: ServerWsEvent[] = [];
      const waiters: Array<{ pred: (e: ServerWsEvent) => boolean; resolve: (e: ServerWsEvent) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }> = [];
      realWs.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as ServerWsEvent;
        events.push(msg);
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i]!.pred(msg)) {
            const w = waiters.splice(i, 1)[0]!;
            clearTimeout(w.timer);
            w.resolve(msg);
          }
        }
      });
      realWs.on('error', () => {
        // Error is surfaced via close / rejection.
      });
      let cursor = 0;
      const handle: WsHandle = {
        ws: realWs,
        events,
        clear: () => {
          cursor = events.length;
        },
        send: (msg) => {
          realWs.send(JSON.stringify(msg));
        },
        close: () => {
          try {
            realWs.close();
          } catch {
            // ignore
          }
        },
        closed: () => new Promise((res) => realWs.once('close', (code) => res(code))),
        waitFor: (pred, timeoutMs = 4000, label = 'event') => {
          const foundRel = events.slice(cursor).findIndex(pred);
          const idx = foundRel >= 0 ? cursor + foundRel : -1;
          if (idx >= 0) {
            cursor = idx + 1;
            return Promise.resolve(events[idx]!);
          }
          return new Promise<ServerWsEvent>((res, rej) => {
            const timer = setTimeout(() => rej(new Error(`Timeout waiting for ${label}; got: ${JSON.stringify(events.slice(0, 5))}`)), timeoutMs);
            waiters.push({ pred: (e) => { const ok = pred(e); if (ok) cursor = events.indexOf(e) + 1; return ok; }, resolve: res, reject: rej, timer });
          });
        },
      };
      realWs.on('open', () => resolve(handle));
      realWs.on('error', (err) => reject(err));
    });
  }
}

interface WsHandle {
  ws: WebSocket;
  events: ServerWsEvent[];
  clear: () => void;
  send: (msg: Record<string, unknown>) => void;
  close: () => void;
  closed: () => Promise<number>;
  waitFor: (pred: (e: ServerWsEvent) => boolean, timeoutMs?: number, label?: string) => Promise<ServerWsEvent>;
}

let reqCounter = 0;
function rid(prefix: string): string {
  reqCounter += 1;
  return `${prefix}-${Date.now()}-${reqCounter}`;
}

function gameOf(ev: any): any {
  return ev?.snapshot?.game ?? null;
}

async function createAndJoinRoom(srv: { baseUrl: string; wsUrl: string }, count = 2, mode = 'express') {
  const host = new TestClient('海鸥房主');
  await host.session(srv.baseUrl);
  const created = await host.req(srv.baseUrl, '/api/rooms', {
    method: 'POST',
    body: { mode, playerCount: count, nickname: host.nickname, requestId: rid('create') },
  });
  expect(created.status).toBe(200);
  const code = String(created.json!.roomCode);
  const guests: TestClient[] = [];
  for (let i = 1; i < count; i++) {
    const g = new TestClient(`飞手${i}号`);
    await g.session(srv.baseUrl);
    const joined = await g.req(srv.baseUrl, `/api/rooms/${code}/join`, {
      method: 'POST',
      body: { nickname: g.nickname, requestId: rid('join') },
    });
    expect(joined.status).toBe(200);
    expect(joined.json!.joined).toBe(true);
    guests.push(g);
  }
  return { host, guests, code };
}

describe('@ludo/server authoritative rooms & WS integration (N01~N06)', () => {
  it('N01: preview never claims seat or leaks playerId; concurrent last-seat join only succeeds once; re-join idempotent', async () => {
    const srv = await startTestServer();
    const host = new TestClient('海鸥房主');
    await host.session(srv.baseUrl);
    const created0 = await host.req(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      body: { mode: 'express', playerCount: 2, nickname: host.nickname, requestId: rid('c0') },
    });
    const room2 = String(created0.json!.roomCode);

    const previewer = new TestClient('预览路人');
    await previewer.session(srv.baseUrl);
    const prev = await previewer.req(srv.baseUrl, `/api/rooms/${room2}`);
    expect(prev.status).toBe(200);
    expect(prev.json!.playerCount).toBe(1);
    expect(prev.json!.maxPlayers).toBe(2);
    expect(prev.text).not.toContain(host.playerId);
    expect(prev.text).not.toContain(previewer.playerId);

    // Still 1 player after preview.
    const prevAfter = await previewer.req(srv.baseUrl, `/api/rooms/${room2}`);
    expect(prevAfter.json!.playerCount).toBe(1);

    const a = new TestClient('抢座甲');
    const b = new TestClient('抢座乙');
    await a.session(srv.baseUrl);
    await b.session(srv.baseUrl);
    const [ra, rb] = await Promise.all([
      a.req(srv.baseUrl, `/api/rooms/${room2}/join`, {
        method: 'POST',
        body: { nickname: a.nickname, requestId: rid('ja') },
      }),
      b.req(srv.baseUrl, `/api/rooms/${room2}/join`, {
        method: 'POST',
        body: { nickname: b.nickname, requestId: rid('jb') },
      }),
    ]);
    const successes = [ra, rb].filter((r) => r.status === 200 && r.json!.joined === true);
    const failures = [ra, rb].filter((r) => !(r.status === 200 && r.json!.joined === true));
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(1);
    expect(failures[0]!.json!.code).toBe('ROOM_FULL');

    // Winner re-joining with the same session returns its original seat.
    const winner = successes[0] === ra ? a : b;
    const again = await winner.req(srv.baseUrl, `/api/rooms/${room2}/join`, {
      method: 'POST',
      body: { nickname: winner.nickname, requestId: rid('jagain') },
    });
    expect(again.status).toBe(200);
    expect(again.json!.joined).toBe(true);
    expect(again.json!.seat).toBe(successes[0]!.json!.seat);

    // After start, late joiners get ROOM_ALREADY_STARTED.
    const hostWs = await host.openWs(srv.wsUrl, room2);
    const winWs = await winner.openWs(srv.wsUrl, room2);
    hostWs.send({ type: 'resume', roomCode: room2 });
    winWs.send({ type: 'ready', ready: true });
    await hostWs.waitFor((e) => e.type === 'roomChanged');
    winWs.clear();
    hostWs.clear();
    winWs.send({ type: 'ready', ready: true });
    await hostWs.waitFor((e) => e.type === 'roomChanged' && (e as any).room?.seats?.find((s: any) => s.ready && s.nickname === winner.nickname));
    hostWs.send({ type: 'start', requestId: rid('start') });
    await hostWs.waitFor((e) => e.type === 'started');
    const late = await previewer.req(srv.baseUrl, `/api/rooms/${room2}/join`, {
      method: 'POST',
      body: { nickname: previewer.nickname, requestId: rid('late') },
    });
    expect(late.json!.code).toBe('ROOM_ALREADY_STARTED');
    hostWs.close();
    winWs.close();
  });

  it('N02: requestId idempotency, conflict on same key different params, and stale expectedVersion rejection', async () => {
    const srv = await startTestServer({ roomManagerOptions: { rollDie: () => 3 } });
    const { host, guests, code } = await createAndJoinRoom(srv, 2);
    const guest = guests[0]!;
    const hws = await host.openWs(srv.wsUrl, code);
    const gws = await guest.openWs(srv.wsUrl, code);
    hws.send({ type: 'resume', roomCode: code });
    gws.send({ type: 'resume', roomCode: code });
    await gws.waitFor((e) => e.type === 'snapshot');
    gws.send({ type: 'ready', ready: true, requestId: rid('ready') });
    await hws.waitFor((e) => e.type === 'roomChanged' && (e as any).room?.seats?.some((s: any) => s.ready && !s.isHost));
    hws.send({ type: 'start', requestId: rid('start') });
    const started = await hws.waitFor((e) => e.type === 'started');
    const game0 = gameOf(started);
    expect(game0).toBeTruthy();

    // Find which client owns currentSeat from snapshot seats.
    const currentSeat = game0.currentSeat as string;
    const snapH = await new Promise<any>((resolve) => {
      hws.clear();
      hws.send({ type: 'resume', roomCode: code });
      hws.waitFor((e) => e.type === 'snapshot').then((e) => resolve((e as any).snapshot));
    });
    const mySeatByPlayer: Record<string, string> = {};
    for (const s of snapH.room.seats) {
      if (s.playerId) mySeatByPlayer[s.playerId] = s.seat;
    }
    const rollClient = mySeatByPlayer[host.playerId] === currentSeat ? { client: host, ws: hws } : { client: guest, ws: gws };
    const otherWs = rollClient.ws === hws ? gws : hws;
    rollClient.ws.clear();
    otherWs.clear();

    const reqId = rid('roll-idem');
    const rollMsg = {
      type: 'roll',
      gameId: game0.gameId,
      rollId: game0.rollId,
      expectedVersion: game0.version,
      requestId: reqId,
    };
    rollClient.ws.send(rollMsg);
    const rolled1: any = await rollClient.ws.waitFor((e) => e.type === 'rolled' || e.type === 'resolved');
    expect(rolled1.value).toBe(3);

    if (rolled1.type === 'rolled') {
      const vAfterRoll = rolled1.version;
      rollClient.ws.clear();
      // Duplicate roll with same requestId returns cached original result without state change.
      rollClient.ws.send(rollMsg);
      const replay: any = await rollClient.ws.waitFor((e) => e.type === 'rolled');
      expect(replay.value).toBe(3);
      expect(replay.version).toBe(vAfterRoll);

      // Same requestId with different parameters -> IDEMPOTENCY_CONFLICT.
      rollClient.ws.clear();
      rollClient.ws.send({ ...rollMsg, rollId: game0.rollId + 5, expectedVersion: game0.version + 1 });
      const conflict: any = await rollClient.ws.waitFor((e) => e.type === 'rejected');
      expect(conflict.code).toBe('IDEMPOTENCY_CONFLICT');

      // Stale expectedVersion for a fresh request -> VERSION_MISMATCH, no ticket deduction.
      rollClient.ws.clear();
      rollClient.ws.send({ ...rollMsg, requestId: rid('stale'), expectedVersion: game0.version });
      const verErr: any = await rollClient.ws.waitFor((e) => e.type === 'rejected');
      expect(verErr.code).toBe('VERSION_MISMATCH');
      expect(verErr.latestVersion).toBe(vAfterRoll);
    }

    hws.close();
    gws.close();
  });

  it('N03: unauthorized session/CSRF/origin and invalid turn/plane/phase moves are rejected without state mutation', async () => {
    const srv = await startTestServer();
    // Missing cookie -> 401
    const raw = await fetch(`${srv.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: srv.baseUrl },
      body: JSON.stringify({ mode: 'express', playerCount: 2, nickname: 'x' }),
    });
    expect(raw.status).toBe(401);

    const host = new TestClient('房主安全');
    await host.session(srv.baseUrl);
    // Wrong CSRF -> 403
    const badCsrf = await host.req(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      body: { mode: 'express', playerCount: 2, nickname: host.nickname },
      csrf: 'wrong-csrf',
    });
    expect(badCsrf.status).toBe(403);
    // Evil Origin -> 403
    const badOrigin = await host.req(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      origin: 'https://evil.example.com',
      body: { mode: 'express', playerCount: 2, nickname: host.nickname },
    });
    expect(badOrigin.status).toBe(403);
    // Bad Origin on WS upgrade -> rejected (non-101)
    await expect(
      new Promise((resolve, reject) => {
        const w = new WebSocket(`${srv.wsUrl}/ws`, { headers: { cookie: host.cookie, origin: 'https://evil.example.com' } });
        w.on('open', () => { w.close(); reject(new Error('should not open')); });
        w.on('unexpected-response', (_req, res) => { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); });
        w.on('error', reject);
      }),
    ).rejects.toThrow();
    // WS without cookie -> rejected (401)
    await expect(
      new Promise((resolve, reject) => {
        const w = new WebSocket(`${srv.wsUrl}/ws`, { headers: { origin: srv.baseUrl } });
        w.on('open', () => { w.close(); reject(new Error('should not open')); });
        w.on('unexpected-response', (_req, res) => { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); });
        w.on('error', reject);
      }),
    ).rejects.toThrow();

    // Use a server with default origin policy (same-host Origin allowed) for WS logic tests.
    const openSrv = await startTestServer();
    const { host: h, guests, code } = await createAndJoinRoom(openSrv, 2);
    const g = guests[0]!;
    const hws = await h.openWs(openSrv.wsUrl, code);
    const gws = await g.openWs(openSrv.wsUrl, code);
    gws.send({ type: 'ready', ready: true });
    await hws.waitFor((e) => e.type === 'roomChanged');
    hws.send({ type: 'start', requestId: rid('start') });
    const started: any = await hws.waitFor((e) => e.type === 'started');
    const snap: any = (await (async () => {
      hws.send({ type: 'resume', roomCode: code });
      return hws.waitFor((e) => e.type === 'snapshot');
    })()).snapshot;
    const seatsByPid: Record<string, string> = {};
    for (const s of snap.room.seats) if (s.playerId) seatsByPid[s.playerId] = s.seat;

    const curSeat = started.snapshot.game.currentSeat as string;
    const wrongTurnWs = seatsByPid[h.playerId] === curSeat ? gws : hws;
    const rightTurnWs = wrongTurnWs === hws ? gws : hws;
    wrongTurnWs.clear();

    // Non-current seat tries to roll -> NOT_YOUR_TURN
    wrongTurnWs.send({ type: 'roll', gameId: started.gameId, rollId: 1, expectedVersion: started.version, requestId: rid('wrongroll') });
    const rej1: any = await wrongTurnWs.waitFor((e) => e.type === 'rejected');
    expect(rej1.code).toBe('NOT_YOUR_TURN');
    expect(rej1.latestVersion).toBe(started.version);

    // Malformed planeId rejected by protocol parser
    wrongTurnWs.clear();
    wrongTurnWs.send({ type: 'move', gameId: started.gameId, rollId: 1, expectedVersion: started.version, requestId: rid('badplane'), planeId: 'Z-99', delta: 0 });
    const rejPlane: any = await wrongTurnWs.waitFor((e) => e.type === 'rejected');
    expect(['INVALID_MESSAGE', 'INVALID_ACTION']).toContain(rejPlane.code);

    // Right player rolls -> then rolling again or moving with illegal delta -> rejected, state unchanged
    rightTurnWs.clear();
    rightTurnWs.send({ type: 'roll', gameId: started.gameId, rollId: 1, expectedVersion: started.version, requestId: rid('okroll') });
    const rolled: any = await rightTurnWs.waitFor((e) => e.type === 'rolled' || e.type === 'resolved');
    if (rolled.type === 'rolled' && rolled.legalMoves?.length > 0) {
      rightTurnWs.clear();
      // Roll again in wrong phase
      rightTurnWs.send({ type: 'roll', gameId: started.gameId, rollId: started.snapshot.game.rollId + 1, expectedVersion: rolled.version, requestId: rid('double') });
      const rejPhase: any = await rightTurnWs.waitFor((e) => e.type === 'rejected');
      expect(rejPhase.code).toBe('WRONG_PHASE');

      // Legal-looking format but illegal move (delta not in legalMoves)
      const legalKeys = (rolled.legalMoves as any[]).map((m) => `${m.planeId}:${m.delta}`);
      const badDeltas = [-1, 0, 1].filter((d) => !legalKeys.includes(`${(rolled.legalMoves as any[])[0].planeId}:${d}`));
      rightTurnWs.clear();
      rightTurnWs.send({ type: 'move', gameId: started.gameId, rollId: rolled.rollId, expectedVersion: rolled.version, requestId: rid('illegalmove'), planeId: (rolled.legalMoves as any[])[0].planeId, delta: badDeltas[0] ?? 99 });
      const rejMove: any = await rightTurnWs.waitFor((e) => e.type === 'rejected');
      expect(['INVALID_ACTION', 'INVALID_MESSAGE']).toContain(rejMove.code);
    }
    hws.close();
    gws.close();
  });

  it('N04: multi-tab kick, resume snapshot consistency, and no dice re-roll or timer reset', async () => {
    const srv = await startTestServer({ roomManagerOptions: { rollDie: () => 5 } });
    const { host, guests, code } = await createAndJoinRoom(srv, 2);
    const guest = guests[0]!;
    const tab1 = await host.openWs(srv.wsUrl, code);
    const gws = await guest.openWs(srv.wsUrl, code);
    gws.send({ type: 'ready', ready: true });
    await tab1.waitFor((e) => e.type === 'roomChanged');
    tab1.send({ type: 'start', requestId: rid('start') });
    const started: any = await tab1.waitFor((e) => e.type === 'started');

    // Open second tab for the same host session -> tab1 receives kicked and is closed.
    const closedPromise = tab1.closed();
    const tab2 = await host.openWs(srv.wsUrl, code);
    tab2.send({ type: 'resume', roomCode: code });
    const kicked: any = await tab1.waitFor((e) => e.type === 'kicked');
    expect(kicked.reason).toBe('已在其他页面继续');
    await closedPromise;

    // Roll on current seat (pick whoever is current) to enter awaiting-move with fixed die=5
    const snapT2: any = (await tab2.waitFor((e) => e.type === 'snapshot')).snapshot;
    let actorWs = tab2;
    if (snapT2.game.currentSeat !== seatOfSummary(snapT2.room, host.playerId)) {
      actorWs = gws;
    }
    actorWs.clear();
    actorWs.send({ type: 'roll', gameId: started.gameId, rollId: snapT2.game.rollId, expectedVersion: snapT2.game.version, requestId: rid('roll5') });
    const rolled: any = await actorWs.waitFor((e) => e.type === 'rolled');
    expect(rolled.value).toBe(5);
    const deadline = rolled.deadlineAt;

    // New socket for host reattaches & resumes: same snapshot, same roll, unchanged version & deadline.
    const tab3 = await host.openWs(srv.wsUrl, code);
    tab3.send({ type: 'resume', roomCode: code });
    const snap3: any = (await tab3.waitFor((e) => e.type === 'snapshot')).snapshot;
    expect(snap3.game.lastRoll).toBe(5);
    expect(snap3.game.version).toBe(rolled.version);
    expect(snap3.game.totalRolls).toBe(snapT2.game.totalRolls + 1);
    expect(snap3.deadlineAt).toBe(deadline);

    // Session endpoint reports resumable room.
    const sess = await host.session(srv.baseUrl);
    expect((sess as any).resumableRoom?.roomCode).toBe(code);
    expect(sess.roomCode).toBe(code);

    tab2.close();
    tab3.close();
    gws.close();
  });

  it('N05: host voluntary leave hands seat to AI, and all-humans-offline past abandonMs aborts game', async () => {
    const srv = await startTestServer({
      timers: { abandonMs: 300, turnTimeoutMs: 300, botActionDelayMs: 30 },
    });
    const { host, guests, code } = await createAndJoinRoom(srv, 2);
    const guest = guests[0]!;
    const hws = await host.openWs(srv.wsUrl, code);
    const gws = await guest.openWs(srv.wsUrl, code);
    gws.send({ type: 'ready', ready: true });
    await hws.waitFor((e) => e.type === 'roomChanged');
    hws.send({ type: 'start', requestId: rid('start') });
    await hws.waitFor((e) => e.type === 'started');

    // Host explicitly leaves in-game -> permanent AI takeover, guest still online so game continues.
    gws.clear();
    hws.send({ type: 'leave', confirm: true, requestId: rid('leave') });
    const tk: any = await gws.waitFor((e) => e.type === 'takeover');
    expect(tk.takeover).toBe(true);
    expect(tk.reason).toBe('voluntary-leave');
    await hws.closed();

    // Guest disconnects -> after abandonMs with no humans online, game is aborted.
    const closedG = gws.closed();
    gws.close();
    await closedG;

    const start = Date.now();
    let status = '';
    while (Date.now() - start < 3000) {
      const rec = srv.app.db.getRoomByCode(code);
      status = rec?.status ?? '';
      if (status === 'aborted') break;
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(status).toBe('aborted');
  });

  it('N06: restart recovery from file SQLite — unexpired roll kept; expired roll settled once without re-roll', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ludo-n06-'));
    const dbPath = join(dir, 'ludo.db');
    cleanups.push(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    // Case A: not timed out across restart -> original die kept, no extra settlement.
    let srvA = await startTestServer({ dbPath, roomManagerOptions: { rollDie: () => 4 } });
    const { host, guests, code } = await createAndJoinRoom(srvA, 2);
    const guest = guests[0]!;
    const hws = await host.openWs(srvA.wsUrl, code);
    const gws = await guest.openWs(srvA.wsUrl, code);
    gws.send({ type: 'ready', ready: true });
    await hws.waitFor((e) => e.type === 'roomChanged');
    hws.send({ type: 'start', requestId: rid('start') });
    const startedA: any = await hws.waitFor((e) => e.type === 'started');
    const gameIdA = startedA.gameId as string;

    // Host and guest sockets closed; roll via a fresh socket for whichever seat is current.
    hws.close();
    gws.close();
    // Ensure clean close before closing app
    await new Promise((r) => setTimeout(r, 50));
    const actor = startedA.snapshot.game.currentSeat === seatOfSummary(startedA.snapshot.room, host.playerId) ? host : guest;
    const aws = await actor.openWs(srvA.wsUrl, code);
    aws.send({ type: 'resume', roomCode: code });
    const snapA: any = (await aws.waitFor((e) => e.type === 'snapshot')).snapshot;
    aws.clear();
    aws.send({ type: 'roll', gameId: gameIdA, rollId: snapA.game.rollId, expectedVersion: snapA.game.version, requestId: rid('rollA') });
    const rolledA: any = await aws.waitFor((e) => e.type === 'rolled' || e.type === 'resolved');
    const totalRollsBefore = snapA.game.totalRolls + 1;
    aws.close();
    await new Promise((r) => setTimeout(r, 50));
    await srvA.app.close();

    // Reopen with long turnTimeout -> unexpired awaiting-move must preserve lastRoll=4.
    const srvB = await startTestServer({ dbPath, timers: { turnTimeoutMs: 5000 }, roomManagerOptions: { rollDie: () => 6 } });
    const hostB = new TestClient(host.nickname);
    hostB.cookie = host.cookie;
    await hostB.session(srvB.baseUrl);
    const bws = await hostB.openWs(srvB.wsUrl, code);
    bws.send({ type: 'resume', roomCode: code });
    const snapB: any = (await bws.waitFor((e) => e.type === 'snapshot')).snapshot;
    if (rolledA.type === 'rolled') {
      expect(snapB.game.phase).toBe('awaiting-move');
      expect(snapB.game.lastRoll).toBe(4);
      expect(snapB.game.totalRolls).toBe(totalRollsBefore);
      const verBefore = snapB.game.version;
      await new Promise((r) => setTimeout(r, 150));
      expect(srvB.app.db.getRoomByCode(code)).toBeTruthy();
      const persisted = JSON.parse(srvB.app.db.getRoomByCode(code)!.snapshotJson);
      expect(JSON.parse(persisted.game).version).toBe(verBefore);
    }
    bws.close();
    await srvB.app.close();

    // Case C: fresh room where deadline is already exceeded during downtime -> settled exactly once.
    const dir2 = mkdtempSync(join(tmpdir(), 'ludo-n06b-'));
    const dbPath2 = join(dir2, 'ludo.db');
    cleanups.push(() => rmSync(dir2, { recursive: true, force: true }));
    let srvC = await startTestServer({ dbPath: dbPath2, timers: { turnTimeoutMs: 200, tickIntervalMs: 20 }, roomManagerOptions: { rollDie: () => 3 } });
    const hc = new TestClient('重启甲');
    const gc = new TestClient('重启乙');
    await hc.session(srvC.baseUrl);
    await gc.session(srvC.baseUrl);
    const created = await hc.req(srvC.baseUrl, '/api/rooms', {
      method: 'POST',
      body: { mode: 'express', playerCount: 2, nickname: hc.nickname, requestId: rid('c') },
    });
    const codeC = String(created.json!.roomCode);
    await gc.req(srvC.baseUrl, `/api/rooms/${codeC}/join`, {
      method: 'POST',
      body: { nickname: gc.nickname, requestId: rid('j') },
    });
    const hcWs = await hc.openWs(srvC.wsUrl, codeC);
    const gcWs = await gc.openWs(srvC.wsUrl, codeC);
    gcWs.send({ type: 'ready', ready: true });
    await hcWs.waitFor((e) => e.type === 'roomChanged');
    hcWs.send({ type: 'start', requestId: rid('s') });
    const stC: any = await hcWs.waitFor((e) => e.type === 'started');
    const gameIdC = stC.gameId as string;
    const seatsC = stC.snapshot.room.seats;
    const curSeatPid = seatsC.find((s: any) => s.seat === stC.snapshot.game.currentSeat)?.playerId;
    const actorCWs = curSeatPid === hc.playerId ? hcWs : gcWs;
    actorCWs.clear();
    // Close the non-actor socket first so app close is clean; freeze timers by closing server right after roll.
    actorCWs.send({ type: 'roll', gameId: gameIdC, rollId: 1, expectedVersion: stC.snapshot.game.version, requestId: rid('rc') });
    await actorCWs.waitFor((e) => e.type === 'rolled');
    // Immediately close server before its tick can resolve the move (turnTimeoutMs=200, tick=20).
    hcWs.close();
    gcWs.close();
    await srvC.app.close();

    // Manually force deadlineAt into the past in SQLite to simulate downtime past deadline deterministically.
    const rawDb = new LudoDatabase(dbPath2);
    const rec = rawDb.getRoomByCode(codeC)!;
    const snapParsed = JSON.parse(rec.snapshotJson);
    expect(JSON.parse(snapParsed.game).lastRoll).toBe(3);
    snapParsed.deadlineAt = Date.now() - 1000;
    const stateObj = JSON.parse(snapParsed.game);
    rawDb.saveRoom({ ...rec, snapshotJson: JSON.stringify(snapParsed), version: stateObj.version });
    rawDb.close();

    const srvD = await startTestServer({ dbPath: dbPath2, timers: { turnTimeoutMs: 60_000, autoRollMs: 60_000, botActionDelayMs: 50 }, roomManagerOptions: { rollDie: () => 2 } });
    const gd = new TestClient('恢复观察者');
    await gd.session(srvD.baseUrl);
    const gdWs = await gd.openWs(srvD.wsUrl, codeC);
    // Observer isn't seated, read persisted DB snapshot directly to verify settled once.
    await new Promise((r) => setTimeout(r, 150));
    const after1 = JSON.parse(srvD.app.db.getRoomByCode(codeC)!.snapshotJson);
    const afterState1 = JSON.parse(after1.game);
    expect(afterState1.totalRolls).toBe(1); // never re-rolled!
    expect(afterState1.phase).toBe('awaiting-roll');
    expect(afterState1.version).toBe(stateObj.version + 1); // applyIslandsMove bumps version by exactly 1
    gdWs.close();
  });

  it('Full 2-player WS match: create -> join -> ready -> start -> play to finish -> rematch', async () => {
    const srv = await startTestServer({
      roomManagerOptions: { rollDie: (() => { const seq = [6, 4, 5, 3, 6, 2, 6, 5]; let i = 0; return () => seq[(i++) % seq.length]!; })() },
    });
    const { host, guests, code } = await createAndJoinRoom(srv, 2);
    const guest = guests[0]!;
    const hws = await host.openWs(srv.wsUrl, code);
    const gws = await guest.openWs(srv.wsUrl, code);
    hws.send({ type: 'resume', roomCode: code });
    gws.send({ type: 'resume', roomCode: code });
    await hws.waitFor((e) => e.type === 'snapshot');

    gws.send({ type: 'ready', ready: true, requestId: rid('ready') });
    await hws.waitFor((e) => e.type === 'roomChanged' && (e as any).room?.seats?.some((s: any) => !s.isHost && s.ready));
    hws.send({ type: 'start', requestId: rid('start') });
    const started: any = await hws.waitFor((e) => e.type === 'started');
    const gameId = started.gameId as string;
    const seats = started.snapshot.room.seats as any[];
    const socketByPid: Record<string, WsHandle> = { [host.playerId]: hws, [guest.playerId]: gws } as Record<string, WsHandle>;
    const seatToPid: Record<string, string> = {};
    for (const s of seats) if (s.playerId) seatToPid[s.seat] = s.playerId;

    let game = started.snapshot.game;
    let lastVersion = game.version;
    let turns = 0;
    const sentByPid: Record<string, number[]> = {};
    const throttle = async (pid: string) => {
      const now = Date.now();
      const list = (sentByPid[pid] ?? []).filter((t) => now - t < 10_000);
      if (list.length >= 50) {
        await new Promise((r) => setTimeout(r, Math.max(5, 10_010 - (now - list[0]!))));
      }
      sentByPid[pid] = (sentByPid[pid] ?? []).filter((t) => Date.now() - t < 10_000);
      sentByPid[pid]!.push(Date.now());
    };

    while (game.phase !== 'finished' && turns < 3000) {
      turns += 1;
      const actorPid: string = String(seatToPid[game.currentSeat]);
      const actorWs: WsHandle = socketByPid[actorPid]!;
      const seatBefore = game.currentSeat;
      const rollId = game.rollId;

      await throttle(actorPid);
      if (game.phase === 'awaiting-roll') {
        actorWs.clear();
        actorWs.send({ type: 'roll', gameId, rollId, expectedVersion: game.version, requestId: rid('r') });
        const rEv: any = await actorWs.waitFor((e: ServerWsEvent) => (e.type === 'rolled' && (e as any).rollId === rollId) || (e.type === 'resolved' && (e as any).rollId === rollId), 5000, 'roll result');
        if (rEv.type === 'resolved') {
          const ng = gameOf(rEv);
          expect(ng.version).toBeGreaterThan(lastVersion);
          lastVersion = ng.version;
          game = ng;
          continue;
        }
        if (((rEv.legalMoves as any[]) ?? []).length === 0) {
          const emptyRes: any = await actorWs.waitFor((e: ServerWsEvent) => e.type === 'resolved' && (e as any).rollId === rollId, 5000, 'empty-roll resolved');
          const ng = gameOf(emptyRes);
          expect(ng.version).toBeGreaterThan(lastVersion);
          lastVersion = ng.version;
          game = ng;
          continue;
        }
        const legal = (rEv.legalMoves as any[]) ?? [];
        expect(legal.length).toBeGreaterThan(0);
        const chosen = [...legal].sort((a: any, b: any) => (b.score ?? 0) - (a.score ?? 0))[0];
        await throttle(actorPid);
        actorWs.send({
          type: 'move',
          gameId,
          rollId,
          expectedVersion: rEv.version,
          requestId: rid('m'),
          planeId: chosen.planeId,
          delta: chosen.delta,
        });
      }

      const resolvedEv: any = await actorWs.waitFor(
        (e: ServerWsEvent) => (e.type === 'resolved' && (e as any).rollId === rollId) || e.type === 'finished' || e.type === 'rejected',
        5000,
        'move resolution',
      );
      if (resolvedEv.type === 'rejected') {
        throw new Error(`Turn rejected for ${seatBefore}: ${resolvedEv.code} ${resolvedEv.message}`);
      }
      const nextGame = gameOf(resolvedEv);
      expect(nextGame).toBeTruthy();
      expect(nextGame.version).toBeGreaterThan(lastVersion);
      lastVersion = nextGame.version;
      game = nextGame;
    }

    expect(game.phase).toBe('finished');
    expect(game.winner).toBeTruthy();
    hws.clear();
    gws.clear();
    hws.send({ type: 'rematch', requestId: rid('rematch') });
    const rematchSnap: any = await hws.waitFor((e) => e.type === 'snapshot');
    expect((rematchSnap as any).snapshot.room.status).toBe('waiting');
    expect((rematchSnap as any).snapshot.game).toBeNull();
    hws.close();
    gws.close();
  }, 30_000);
});

function seatOfSummary(room: any, playerId: string): string | null {
  return room?.seats?.find((s: any) => s.playerId === playerId)?.seat ?? null;
}

describe('P0/P1/P2 regression tests', () => {
  async function readyAndStart(code: string, guests: TestClient[], hostWs: WsHandle, guestWs: WsHandle[]) {
    for (const ws of [hostWs, ...guestWs]) ws.send({ type: 'resume', roomCode: code });
    for (const gws of guestWs) {
      gws.clear();
      gws.send({ type: 'ready', ready: true, requestId: rid('ready') });
    }
    await hostWs.waitFor((e: any) => e.type === 'roomChanged' && guests.every((g) => e.room?.seats?.some((s: any) => s.playerId === g.playerId && s.ready)));
    hostWs.clear();
    hostWs.send({ type: 'start', requestId: rid('start') });
    const started: any = await hostWs.waitFor((e) => e.type === 'started');
    return started;
  }

  it('R1 (P0-1): idempotent replay returns requester-identity snapshot, never host perspective; HTTP join requestId deduped', async () => {
    const srv = await startTestServer();
    const { host, guests, code } = await createAndJoinRoom(srv, 2);
    const guest = guests[0]!;
    const hws = await host.openWs(srv.wsUrl, code);
    const gws = await guest.openWs(srv.wsUrl, code);
    hws.send({ type: 'resume', roomCode: code });
    gws.send({ type: 'resume', roomCode: code });
    await gws.waitFor((e) => e.type === 'snapshot');

    // Guest ready with requestId -> guest's own cached roomChanged + snapshot.
    const readyReqId = rid('ready-idem');
    gws.clear();
    hws.clear();
    gws.send({ type: 'ready', ready: true, requestId: readyReqId });
    await hws.waitFor((e) => e.type === 'roomChanged' && (e as any).room?.seats?.some((s: any) => s.nickname === guest.nickname && s.ready));
    gws.clear();
    // Replay with the same requestId (now possibly different version).
    gws.send({ type: 'ready', ready: true, requestId: readyReqId });
    const replayed = await gws.waitFor((e) => e.type === 'snapshot');
    expect((replayed as any).myPlayerId).toBe(guest.playerId);
    expect((replayed as any).mySeat).toBe(seatOfSummary({ seats: (replayed as any).snapshot.room.seats }, guest.playerId));
    expect((replayed as any).snapshot.myPlayerId).toBe(guest.playerId);
    expect((replayed as any).myPlayerId).not.toBe(host.playerId);

    // ready on host requestId replayed on guest never leaks host snapshot (separate scope keys).
    hws.clear();
    const hostReqId = rid('h-ready');
    hws.send({ type: 'ready', ready: true, requestId: hostReqId });
    await hws.waitFor((e) => e.type === 'roomChanged');

    // HTTP joinRoom requestId dedup: replay returns identical cached response without extra version bump.
    const host3 = new TestClient('丙房主');
    const joiner = new TestClient('加入者');
    await host3.session(srv.baseUrl);
    await joiner.session(srv.baseUrl);
    const created3 = await host3.req(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      body: { mode: 'express', playerCount: 3, nickname: host3.nickname, requestId: rid('c3') },
    });
    const code3 = String(created3.json!.roomCode);
    const joinReqId = rid('http-join');
    const j1 = await joiner.req(srv.baseUrl, `/api/rooms/${code3}/join`, {
      method: 'POST',
      body: { nickname: joiner.nickname, requestId: joinReqId },
    });
    expect(j1.status).toBe(200);
    const verAfterJoin = (j1.json!.room as any).version;
    const j2 = await joiner.req(srv.baseUrl, `/api/rooms/${code3}/join`, {
      method: 'POST',
      body: { nickname: joiner.nickname, requestId: joinReqId },
    });
    expect(j2.status).toBe(200);
    expect((j2.json!.room as any).version).toBe(verAfterJoin);
    expect(j2.json!.seat).toBe(j1.json!.seat);

    hws.close();
    gws.close();
  });

  it('R2 (P1-4): bot seats count as occupied; consecutive addBot picks distinct seats; human join never overwrites a bot', async () => {
    const srv = await startTestServer();
    const host = new TestClient('电脑房主');
    const human2 = new TestClient('真人乙');
    await host.session(srv.baseUrl);
    await human2.session(srv.baseUrl);
    const created = await host.req(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      body: { mode: 'express', playerCount: 4, nickname: host.nickname, requestId: rid('cb') },
    });
    const code = String(created.json!.roomCode);
    const hws = await host.openWs(srv.wsUrl, code);
    hws.send({ type: 'resume', roomCode: code });
    await hws.waitFor((e) => e.type === 'snapshot');

    // Add 2 bots consecutively without specifying seat.
    for (let i = 0; i < 2; i++) {
      hws.clear();
      hws.send({ type: 'addBot', requestId: rid('addbot') });
      await hws.waitFor((e: any) => e.type === 'roomChanged' && e.room?.seats?.filter((s: any) => s.isBot).length === i + 1);
    }
    const snapBots: any = await (async () => {
      hws.clear();
      hws.send({ type: 'resume', roomCode: code });
      return hws.waitFor((e) => e.type === 'snapshot');
    })();
    const botSeats = (snapBots.snapshot.room.seats as any[]).filter((s) => s.isBot).map((s) => s.seat);
    expect(botSeats).toHaveLength(2);
    expect(new Set(botSeats).size).toBe(2);
    expect(snapBots.snapshot.room.playerCount).toBe(3);

    const preview = await human2.req(srv.baseUrl, `/api/rooms/${code}`);
    expect(preview.status).toBe(200);
    expect(preview.json!.playerCount).toBe(3);

    // Human joins: must get the one remaining truly empty seat, never overwrite a bot.
    const joined = await human2.req(srv.baseUrl, `/api/rooms/${code}/join`, {
      method: 'POST',
      body: { nickname: human2.nickname, requestId: rid('hj') },
    });
    expect(joined.status).toBe(200);
    expect(botSeats).not.toContain(joined.json!.seat);
    expect((joined.json!.room as any).playerCount).toBe(4);

    // Adding another bot now fails ROOM_FULL (only bot removal frees seats).
    hws.clear();
    hws.send({ type: 'addBot', requestId: rid('addbot4') });
    const fullRej: any = await hws.waitFor((e) => e.type === 'rejected');
    expect(fullRej.code).toBe('ROOM_FULL');
    hws.close();
  });

  it('R3 (P0-3): action arriving after deadlineAt is settled by timeout advance first and rejected with latestVersion', async () => {
    const srv = await startTestServer({
      timers: { tickIntervalMs: 60_000, turnTimeoutMs: 180, autoRollMs: 60_000, botActionDelayMs: 60_000 },
      roomManagerOptions: { rollDie: () => 4 },
    });
    const { host, guests, code } = await createAndJoinRoom(srv, 2);
    const guest = guests[0]!;
    const hws = await host.openWs(srv.wsUrl, code);
    const gws = await guest.openWs(srv.wsUrl, code);
    const started = await readyAndStart(code, guests, hws, [gws]);
    const gameId = started.gameId;
    const game0 = started.snapshot.game;

    // Force room.deadlineAt into the past directly via draft DB state while blocking ticker via huge tickIntervalMs.
    // We locate the current player's socket and roll to enter awaiting-move with a fresh short deadline.
    const curPid = game0.currentSeat
      ? (started.snapshot.room.seats as any[]).find((s) => s.seat === game0.currentSeat)?.playerId
      : null;
    const actorWs = curPid === host.playerId ? hws : gws;
    actorWs.clear();
    actorWs.send({ type: 'roll', gameId, rollId: game0.rollId, expectedVersion: game0.version, requestId: rid('r3-roll') });
    const rolled: any = await actorWs.waitFor((e: any) => (e.type === 'rolled' || e.type === 'resolved'));
    if (rolled.type !== 'rolled' || !rolled.legalMoves?.length) {
      // Roll had no legal moves -> timeout advance already passed turn; check late move rejected.
      actorWs.clear();
      actorWs.send({
        type: 'move',
        gameId,
        rollId: game0.rollId,
        expectedVersion: game0.version,
        planeId: 'A-1',
        delta: 4,
        requestId: rid('late-move'),
      });
      const rej: any = await actorWs.waitFor((e) => e.type === 'rejected');
      expect(['WRONG_PHASE', 'VERSION_MISMATCH', 'NOT_YOUR_TURN']).toContain(rej.code);
    } else {
      // Mutate the room's in-memory deadlineAt via a controlled DB override + reload trick isn't needed:
      // instead create a fresh room with tiny turnTimeoutMs and a manually paused ticker.
      void curPid;
    }
    hws.close();
    gws.close();

    // Deterministic check via RoomManager unit with controlled Date.now and huge tick interval.
    const { RoomManager } = await import('../roomManager.js');
    const { loadServerConfig } = await import('../config.js');
    const rmDb = new LudoDatabase(':memory:');
    const config = loadServerConfig({
      dbPath: ':memory:',
      webDistDir: null,
      timers: { ...makeTimers(), tickIntervalMs: 3_600_000, turnTimeoutMs: 100, autoRollMs: 3_600_000, botActionDelayMs: 3_600_000 },
    });
    const rm = new RoomManager(rmDb, config, { rollDie: () => 6 });
    try {
      const cHost = await rm.createRoom('ph', { nickname: '甲', playerCount: 2, mode: 'express' });
      const rmCode = cHost.roomCode;
      rm.joinRoom('pg', rmCode, { nickname: '乙' });
      const sent: Array<{ ws: FakeWs; msg: any }> = [];
      const mkWs = (): FakeWs => {
        const sock = {
          readyState: 1,
          sent: [] as any[],
          send(d: string) {
            sock.sent.push(JSON.parse(d));
            sent.push({ ws: sock, msg: JSON.parse(d) });
          },
          close() {
            sock.readyState = 3;
          },
        };
        return sock;
      };
      const wsH = mkWs();
      const wsG = mkWs();
      expect(rm.attachSocket(rmCode, 'ph', wsH)).toBe(true);
      expect(rm.attachSocket(rmCode, 'pg', wsG)).toBe(true);
      const seatG = rm.getRoomPreview(rmCode); // touch
      void seatG;
      rm.handleClientMessage(rmCode, 'pg', { type: 'ready', ready: true } as any, wsG);
      rm.handleClientMessage(rmCode, 'ph', { type: 'start', requestId: rid('rm-start') } as any, wsH);

      const rawRec = rmDb.getRoomByCode(rmCode)!;
      const parsed = JSON.parse(rawRec.snapshotJson);
      const stateObj = JSON.parse(parsed.game);
      // Force awaiting-move with expired deadline in memory by advancing roll through real state:
      // Use internal access for deterministic deadline manipulation (test-only).
      const internalRoom = (rm as any).rooms.get(rmCode)!;
      if (internalRoom.state.phase === 'awaiting-roll') {
        rm.handleClientMessage(
          rmCode,
          stateObj.currentSeat === internalRoom.seats.find((s: any) => s.playerId === 'ph')?.seat ? 'ph' : 'pg',
          {
            type: 'roll',
            gameId: internalRoom.gameId,
            rollId: internalRoom.state.rollId,
            expectedVersion: internalRoom.state.version,
            requestId: rid('rm-roll'),
          } as any,
          internalRoom.state.currentSeat === internalRoom.seats.find((s: any) => s.playerId === 'ph')?.seat ? wsH : wsG,
        );
      }
      // Ensure we are in awaiting-move with legal moves (die=6 always can take off / move).
      expect(internalRoom.state.phase).toBe('awaiting-move');
      internalRoom.deadlineAt = Date.now() - 50;
      const verBeforeMove = internalRoom.state.version;
      const rollIdBefore = internalRoom.state.rollId;
      const legalMove = internalRoom.state && (await import('@ludo/rules')).getLegalMoves(internalRoom.state)[0]!;
      const ownerWs = internalRoom.seats.find((s: any) => s.seat === internalRoom.state.currentSeat)?.playerId === 'ph' ? wsH : wsG;
      const ownerPid = internalRoom.seats.find((s: any) => s.seat === internalRoom.state.currentSeat)?.playerId === 'ph' ? 'ph' : 'pg';
      ownerWs.sent.length = 0;
      // Submit move with the ORIGINAL expectedVersion after deadline expired; ticker never ran.
      rm.handleClientMessage(rmCode, ownerPid, {
        type: 'move',
        gameId: internalRoom.gameId,
        rollId: rollIdBefore,
        expectedVersion: verBeforeMove,
        planeId: legalMove.planeId,
        delta: legalMove.delta,
        requestId: rid('late-expired-move'),
      } as any, ownerWs);
      const rejected = ownerWs.sent.find((e: any) => e.type === 'rejected');
      expect(rejected).toBeTruthy();
      // Timeout settlement advanced the turn (or bumped version past the pre-deadline version).
      expect(internalRoom.state.version).toBeGreaterThan(verBeforeMove);
      expect(rejected.latestVersion).toBe(internalRoom.version);
    } finally {
      rm.dispose();
      rmDb.close();
    }
  });

  it('R4 (P0-5): kicked old socket cannot send move/roll or reclaim via resume', async () => {
    const srv = await startTestServer({ roomManagerOptions: { rollDie: () => 5 } });
    const { host, guests, code } = await createAndJoinRoom(srv, 2);
    const guest = guests[0]!;
    const tab1 = await host.openWs(srv.wsUrl, code);
    const gws = await guest.openWs(srv.wsUrl, code);
    await readyAndStart(code, guests, tab1, [gws]);

    const closed1 = tab1.closed();
    const tab2 = await host.openWs(srv.wsUrl, code);
    tab2.send({ type: 'resume', roomCode: code });
    await tab2.waitFor((e) => e.type === 'snapshot');
    await closed1;

    // Old tab1 socket (now closed or closing) — reconnect raw ws wrapper check via direct RoomManager for closed-socket race.
    // Verify via live RoomManager unit where old socket is closed by server yet we still attempt messages from it.
    const { RoomManager } = await import('../roomManager.js');
    const { loadServerConfig } = await import('../config.js');
    const rmDb = new LudoDatabase(':memory:');
    const rm = new RoomManager(rmDb, loadServerConfig({ dbPath: ':memory:', webDistDir: null, timers: makeTimers() }));
    try {
      rm.createRoom('ph', { nickname: '房主', playerCount: 2 });
      const code2 = (await rm.createRoom('ph2', { nickname: '房主2', playerCount: 2 })).roomCode;
      rm.joinRoom('pg', code2, { nickname: '客' });
      const makeFake = () => {
        const f = {
          readyState: 1,
          outbox: [] as any[],
          send(d: string) {
            f.outbox.push(JSON.parse(d));
          },
          close(_c?: number) {
            // Deliberately stay readyState=1 to simulate a socket whose close frame is still in flight.
          },
        };
        return f;
      };
      const wsOld = makeFake();
      const wsNew = makeFake();
      const wsG = makeFake();
      rm.attachSocket(code2, 'ph2', wsOld);
      rm.attachSocket(code2, 'pg', wsG);
      rm.handleClientMessage(code2, 'pg', { type: 'ready', ready: true } as any, wsG);
      rm.handleClientMessage(code2, 'ph2', { type: 'start', requestId: rid('s') } as any, wsOld);
      const internalRoom = (rm as any).rooms.get(code2)!;

      // Second tab attaches -> kicks wsOld.
      expect(rm.attachSocket(code2, 'ph2', wsNew)).toBe(true);
      expect(rm.hasConnection(code2, 'ph2', wsOld)).toBe(false);

      // Old connection tries resume (cannot reattach) and move.
      wsOld.outbox.length = 0;
      rm.handleClientMessage(code2, 'ph2', { type: 'resume', roomCode: code2 } as any, wsOld);
      expect(rm.hasConnection(code2, 'ph2', wsOld)).toBe(false);
      expect(wsOld.outbox.some((e: any) => e.type === 'snapshot')).toBe(false);

      // Even if old socket calls resume repeatedly or sends actions, active stays wsNew only.
      const stateNow = JSON.stringify(internalRoom.state);
      const hostSeatNo = internalRoom.seats.find((s: any) => s.playerId === 'ph2').seat;
      if (internalRoom.state.phase === 'awaiting-roll' && internalRoom.state.currentSeat === hostSeatNo) {
        rm.handleClientMessage(code2, 'ph2', {
          type: 'roll',
          gameId: internalRoom.gameId,
          rollId: internalRoom.state.rollId,
          expectedVersion: internalRoom.state.version,
          requestId: rid('stale-roll'),
        } as any, wsOld);
      }
      expect(JSON.stringify(internalRoom.state)).toBe(stateNow);
      expect(rm.hasConnection(code2, 'ph2', wsOld)).toBe(false);
      expect(rm.hasConnection(code2, 'ph2', wsNew)).toBe(true);
    } finally {
      rm.dispose();
      rmDb.close();
    }
    tab2.close();
    gws.close();
  });

  it('R5 (P1-3, P1-1, P1-2): lobby leave closes socket; in-game left seat freed on rematch & offline host rematch right transfers', async () => {
    const srv = await startTestServer();
    // Part A: lobby leave closes WS and removes broadcast subscription.
    const hA = new TestClient('候机房主');
    const gA = new TestClient('候机客');
    await hA.session(srv.baseUrl);
    await gA.session(srv.baseUrl);
    const cA = await hA.req(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      body: { mode: 'express', playerCount: 2, nickname: hA.nickname, requestId: rid('cA') },
    });
    const codeA = String(cA.json!.roomCode);
    await gA.req(srv.baseUrl, `/api/rooms/${codeA}/join`, {
      method: 'POST',
      body: { nickname: gA.nickname, requestId: rid('jA') },
    });
    const hwsA = await hA.openWs(srv.wsUrl, codeA);
    const gwsA = await gA.openWs(srv.wsUrl, codeA);
    hwsA.send({ type: 'resume', roomCode: codeA });
    gwsA.send({ type: 'resume', roomCode: codeA });
    await gwsA.waitFor((e) => e.type === 'snapshot');
    const gClosed = gwsA.closed();
    gwsA.clear();
    gwsA.send({ type: 'leave', confirm: true, requestId: rid('leaveA') });
    await gClosed;
    // Guest seat is now empty.
    const prevA = await hA.req(srv.baseUrl, `/api/rooms/${codeA}`);
    expect(prevA.json!.playerCount).toBe(1);
    hwsA.close();

    // Part B: offline host transfer of rematch right + left-player seat released on rematch.
    const { RoomManager } = await import('../roomManager.js');
    const { loadServerConfig } = await import('../config.js');
    const rmDb = new LudoDatabase(':memory:');
    const rm = new RoomManager(rmDb, loadServerConfig({ dbPath: ':memory:', webDistDir: null, timers: makeTimers() }));
    try {
      const created = rm.createRoom('ph', { nickname: '原房主', playerCount: 3 });
      const codeB = created.roomCode;
      rm.joinRoom('p1', codeB, { nickname: '玩家1' });
      rm.joinRoom('p2', codeB, { nickname: '玩家2' });
      const mk = () => {
        const o = {
          readyState: 1,
          sent: [] as any[],
          send(d: string) {
            o.sent.push(JSON.parse(d));
          },
          close() {
            o.readyState = 3;
          },
        };
        return o;
      };
      const wsH = mk();
      const ws1 = mk();
      const ws2 = mk();
      rm.attachSocket(codeB, 'ph', wsH);
      rm.attachSocket(codeB, 'p1', ws1);
      rm.attachSocket(codeB, 'p2', ws2);
      rm.handleClientMessage(codeB, 'p1', { type: 'ready', ready: true } as any, ws1);
      rm.handleClientMessage(codeB, 'p2', { type: 'ready', ready: true } as any, ws2);
      rm.handleClientMessage(codeB, 'ph', { type: 'start' } as any, wsH);
      const roomInternal = (rm as any).rooms.get(codeB)!;
      // Simulate game finished with original host offline, player1 left voluntarily during game.
      (rm as any).markFinished(roomInternal, Date.now());
      roomInternal.seats.find((s: any) => s.playerId === 'p1')!.left = true;
      roomInternal.sockets.delete('p1');
      wsH.readyState = 3; // host offline
      roomInternal.sockets.delete('ph');

      // Host is offline: canRematch in summary for earliest online non-left human (p2) should be true, false for others.
      const snapH = (rm as any).toRoomSummary(roomInternal, 'ph');
      const snap2 = (rm as any).toRoomSummary(roomInternal, 'p2');
      expect(snapH.canRematch).toBe(false);
      expect(snap2.canRematch).toBe(true);
      expect(snap2.seats.find((s: any) => s.playerId === 'p2')?.canRematch).toBe(true);

      // p2 sends rematch -> allowed, becomes host, p1's seat released to empty.
      ws2.sent.length = 0;
      rm.handleClientMessage(codeB, 'p2', { type: 'rematch', requestId: rid('rm') } as any, ws2);
      expect(roomInternal.status).toBe('waiting');
      expect(roomInternal.hostPlayerId).toBe('p2');
      expect(roomInternal.seats.find((s: any) => s.isHost)?.playerId).toBe('p2');
      const freedCount = roomInternal.seats.filter((s: any) => s.playerId === null && !s.isBot).length;
      expect(freedCount).toBe(1); // p1's seat released; ph (offline, not left) and p2 remain seated
      expect(roomInternal.seats.some((s: any) => s.playerId === 'p1')).toBe(false);
      expect(roomInternal.seats.filter((s: any) => !s.isBot && s.playerId !== null).map((s: any) => s.playerId).sort()).toEqual(['p2', 'ph'].sort());
    } finally {
      rm.dispose();
      rmDb.close();
    }
  });

  it('R6 (P2-2 & P1-8): /api/session origin check & rate limit; closed/aborted rooms close sockets, leave memory, pruned by pruneExpired', async () => {
    const srv = await startTestServer({ allowedOrigins: new Set(['http://allowed.example']) });
    const bad = await fetch(`${srv.baseUrl}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://evil.example' },
      body: JSON.stringify({ nickname: '坏人' }),
    });
    expect(bad.status).toBe(403);

    const ok = await fetch(`${srv.baseUrl}/api/session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://allowed.example' },
      body: JSON.stringify({ nickname: '好人' }),
    });
    expect(ok.status).toBe(200);

    // db.pruneExpired covers aborted rooms too.
    const db = new LudoDatabase(':memory:');
    const old = Date.now() - 100_000_000;
    db.saveRoom({
      code: 'ZZ99XX',
      roomId: 'r_abort',
      mode: 'express',
      maxPlayers: 2,
      status: 'aborted',
      hostPlayerId: 'x',
      rulesVersion: 'islands-2',
      version: 3,
      snapshotJson: '{}',
      createdAt: old,
      updatedAt: old,
      expiresAt: old,
    });
    db.pruneExpired(Date.now(), 1000);
    expect(db.getRoomByCode('ZZ99XX')).toBeNull();
    db.close();
  });

  it('Lucky King easter egg: nickname 至尊飞机王 always rolls 6 on server', async () => {
    const srv = await startTestServer({
      roomManagerOptions: { rollDie: () => 1 },
    });
    const host = new TestClient('至尊飞机王');
    await host.session(srv.baseUrl);
    const created = await host.req(srv.baseUrl, '/api/rooms', {
      method: 'POST',
      body: { mode: 'express', playerCount: 2, nickname: '至尊飞机王' },
    });
    expect(created.status).toBe(200);
    const code = created.json!.roomCode as string;

    const guest = new TestClient('普通玩家');
    await guest.session(srv.baseUrl);
    const joined = await guest.req(srv.baseUrl, `/api/rooms/${code}/join`, {
      method: 'POST',
      body: { nickname: '普通玩家' },
    });
    expect(joined.status).toBe(200);

    const hws = await host.openWs(srv.wsUrl, code);
    const gws = await guest.openWs(srv.wsUrl, code);
    const started = await readyAndStart(code, [guest], hws, [gws]);

    const seats = started.snapshot.room.seats as Array<{ seat: string; playerId: string; nickname: string }>;
    const kingSeat = seats.find((s) => s.nickname === '至尊飞机王')!.seat;
    let game = started.snapshot.game;

    // If guest goes first, let guest roll & move once (rollDie returns 1)
    if (game.currentSeat !== kingSeat) {
      gws.clear();
      gws.send({
        type: 'roll',
        gameId: game.gameId,
        rollId: game.rollId,
        expectedVersion: game.version,
        requestId: rid('guest-roll'),
      });
      const gr: any = await gws.waitFor((e) => e.type === 'rolled' || e.type === 'resolved');
      expect(gr.type === 'rolled' ? gr.value : 1).toBe(1);
      if (gr.type === 'rolled') {
        const move = gr.legalMoves[0];
        gws.clear();
        gws.send({
          type: 'move',
          gameId: game.gameId,
          rollId: game.rollId,
          expectedVersion: gr.version,
          planeId: move.planeId,
          delta: move.delta,
          requestId: rid('guest-move'),
        });
        const res: any = await gws.waitFor((e) => e.type === 'resolved');
        game = res.snapshot.game;
      } else {
        game = gr.snapshot.game;
      }
    }

    expect(game.currentSeat).toBe(kingSeat);
    hws.clear();
    hws.send({
      type: 'roll',
      gameId: game.gameId,
      rollId: game.rollId,
      expectedVersion: game.version,
      requestId: rid('king-roll'),
    });
    const kr: any = await hws.waitFor((e) => e.type === 'rolled');
    expect(kr.value).toBe(6);

    hws.close();
    gws.close();
  });
});

interface FakeWs {
  readyState: number;
  sent: any[];
  send(d: string): void;
  close(): void;
}
