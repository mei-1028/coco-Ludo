#!/usr/bin/env node
/**
 * End-to-end live verification script for a deployed Ludo server.
 * Usage: node scripts/verify-live.mjs http://10.71.218.53:8088
 */
import { createRequire } from 'node:module';
const require = createRequire(new URL('../apps/server/package.json', import.meta.url));
const WebSocket = require('ws');

const BASE = (process.argv[2] || 'http://127.0.0.1:8088').replace(/\/+$/, '');
const WS_BASE = BASE.replace(/^http/i, 'ws');

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

class ClientSession {
  constructor(name) {
    this.name = name;
    this.cookie = '';
    this.csrf = '';
    this.playerId = '';
  }

  async req(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (this.cookie) headers.cookie = this.cookie;
    if (this.csrf && options.method && options.method !== 'GET') {
      headers['x-ludo-csrf'] = this.csrf;
    }
    if (options.body && !headers['content-type']) {
      headers['content-type'] = 'application/json';
    }
    headers.origin = BASE;
    const res = await fetch(`${BASE}${path}`, { ...options, headers });
    const setCookie = res.headers.getSetCookie?.() ?? (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const sc of setCookie) {
      const pair = sc.split(';')[0];
      if (pair && pair.startsWith('ludo_sid=')) {
        this.cookie = pair;
      }
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // non-json response
    }
    return { status: res.status, text, json, headers: res.headers };
  }

  async init() {
    const res = await this.req('/api/session', {
      method: 'POST',
      body: JSON.stringify({ nickname: this.name }),
    });
    assert(res.status === 200, `session status ${res.status}: ${res.text}`);
    assert(this.cookie.startsWith('ludo_sid='), 'missing ludo_sid cookie');
    this.playerId = res.json.playerId;
    this.csrf = res.json.csrfToken || '';
    return res.json;
  }

  connectWs(roomCode) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${WS_BASE}/ws?room=${encodeURIComponent(roomCode)}`, {
        headers: {
          cookie: this.cookie,
          origin: BASE,
        },
      });
      const events = [];
      const waiters = [];
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString());
        events.push(msg);
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].pred(msg)) {
            const w = waiters.splice(i, 1)[0];
            clearTimeout(w.timer);
            w.resolve(msg);
          }
        }
      });
      const waitFor = (pred, timeoutMs = 8000, label = 'event') => {
        const existing = events.find(pred);
        if (existing) return Promise.resolve(existing);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error(`Timeout waiting for ${label}`)), timeoutMs);
          waiters.push({ pred, resolve: res, timer });
        });
      };
      ws.on('open', () => resolve({ ws, events, waitFor }));
      ws.on('error', reject);
    });
  }
}

async function main() {
  console.log(`[verify-live] Target: ${BASE}`);

  // 1. Health check
  const health = await fetch(`${BASE}/api/health`);
  assert(health.status === 200, `health returned ${health.status}`);
  const healthJson = await health.json();
  assert(healthJson.ok === true, 'health.ok !== true');
  console.log('  [OK] GET /api/health', healthJson);

  // 2. SPA static HTML & deep links (/ , /trade , /r/TEST99) + built JS/CSS asset check
  let homeHtml = '';
  for (const route of ['/', '/trade', '/r/TEST99']) {
    const r = await fetch(`${BASE}${route}`);
    assert(r.status === 200, `SPA route ${route} returned ${r.status}`);
    const html = await r.text();
    assert(html.includes('<div id="app">'), `SPA route ${route} missing #app`);
    if (route === '/') homeHtml = html;
  }
  const assetMatch = homeHtml.match(/\/assets\/[^"']+\.js/);
  assert(assetMatch, 'index.html missing /assets/*.js reference');
  const assetRes = await fetch(`${BASE}${assetMatch[0]}`);
  assert(assetRes.status === 200, `asset ${assetMatch[0]} returned ${assetRes.status}`);
  console.log(`  [OK] SPA routes & bundled asset (${assetMatch[0]}) verified`);

  // 3. Full multiplayer HTTP + WS roundtrip
  const host = new ClientSession('海鸥房主');
  const guest = new ClientSession('蜂鸟嘉宾');
  const extra = new ClientSession('旁观者');
  await host.init();
  await guest.init();
  await extra.init();

  const created = await host.req('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({
      mode: 'express',
      playerCount: 2,
      nickname: host.name,
      requestId: `live-create-${Date.now()}`,
    }),
  });
  assert(created.status === 200 || created.status === 201, `createRoom failed: ${created.status} ${created.text}`);
  const code = created.json.roomCode;
  assert(code && code.length === 6, `invalid roomCode: ${code}`);
  console.log(`  [OK] Created room ${code}`);

  // Preview must not claim seat or leak playerId
  const preview = await guest.req(`/api/rooms/${code}`, { method: 'GET' });
  assert(preview.status === 200, `preview failed: ${preview.status}`);
  assert(preview.json.playerCount === 1 && preview.json.maxPlayers === 2, 'preview counts wrong');
  assert(!JSON.stringify(preview.json).includes(host.playerId), 'preview leaked playerId!');
  console.log('  [OK] Preview clean & non-blocking');

  // Guest joins, extra rejected with ROOM_FULL
  const joined = await guest.req(`/api/rooms/${code}/join`, {
    method: 'POST',
    body: JSON.stringify({ nickname: guest.name, requestId: `live-join-${Date.now()}` }),
  });
  assert(joined.status === 200 && joined.json.joined === true, `guest join failed: ${joined.text}`);

  const fullRes = await extra.req(`/api/rooms/${code}/join`, {
    method: 'POST',
    body: JSON.stringify({ nickname: extra.name, requestId: `live-extra-${Date.now()}` }),
  });
  assert(fullRes.status >= 400 || fullRes.json?.joined === false, `extra join should fail: ${fullRes.text}`);
  console.log('  [OK] Guest joined & 3rd player rejected (ROOM_FULL)');

  // Connect WS for host & guest
  const hConn = await host.connectWs(code);
  const gConn = await guest.connectWs(code);

  hConn.ws.send(JSON.stringify({ type: 'resume', roomCode: code }));
  gConn.ws.send(JSON.stringify({ type: 'resume', roomCode: code }));
  await hConn.waitFor((e) => e.type === 'snapshot', 5000, 'host initial snapshot');
  await gConn.waitFor((e) => e.type === 'snapshot', 5000, 'guest initial snapshot');

  // Guest ready -> Host start
  gConn.ws.send(JSON.stringify({ type: 'ready', ready: true, requestId: `ready-${Date.now()}` }));
  await hConn.waitFor((e) => e.type === 'roomChanged', 5000, 'ready roomChanged');
  hConn.ws.send(JSON.stringify({ type: 'start', requestId: `start-${Date.now()}` }));

  const startedH = await hConn.waitFor((e) => e.type === 'started', 5000, 'host started');
  const startedG = await gConn.waitFor((e) => e.type === 'started', 5000, 'guest started');
  assert(startedH.gameId && startedH.gameId === startedG.gameId, 'gameId mismatch');
  console.log(`  [OK] Match started (gameId=${startedH.gameId})`);

  // Play 6 real turns over WebSocket
  let latestSnap = startedH.snapshot?.game ?? startedH.snapshot;
  const seatByClient = new Map();
  const roomSeats = startedH.snapshot?.room?.seats ?? startedH.snapshot?.seats ?? [];
  for (const s of roomSeats) {
    if (s.playerId === host.playerId || s.nickname === host.name) seatByClient.set(s.seat, { client: host, conn: hConn });
    if (s.playerId === guest.playerId || s.nickname === guest.name) seatByClient.set(s.seat, { client: guest, conn: gConn });
  }

  let turnsPlayed = 0;
  for (let i = 0; i < 6 && latestSnap && latestSnap.phase !== 'finished'; i++) {
    const actor = seatByClient.get(latestSnap.currentSeat);
    if (!actor) break;
    const prevVersion = latestSnap.version;
    const rollId = latestSnap.rollId;
    actor.conn.ws.send(
      JSON.stringify({
        type: 'roll',
        gameId: startedH.gameId,
        rollId,
        expectedVersion: prevVersion,
        requestId: `roll-${i}-${Date.now()}`,
      }),
    );
    const rolled = await actor.conn.waitFor(
      (e) => e.type === 'rolled' && e.rollId === rollId,
      5000,
      `rolled #${i}`,
    );
    const legalMoves = rolled.legalMoves ?? [];
    if (legalMoves.length === 0) {
      const resolved = await actor.conn.waitFor(
        (e) => e.type === 'resolved' && e.version > rolled.version,
        5000,
        `empty-roll resolved #${i}`,
      );
      latestSnap = resolved.snapshot?.game ?? resolved.snapshot ?? latestSnap;
    } else {
      const chosen = legalMoves[0];
      actor.conn.ws.send(
        JSON.stringify({
          type: 'move',
          gameId: startedH.gameId,
          rollId,
          expectedVersion: rolled.version,
          requestId: `move-${i}-${Date.now()}`,
          planeId: chosen.planeId,
          delta: chosen.delta,
        }),
      );
      const resolved = await actor.conn.waitFor(
        (e) => e.type === 'resolved' && e.version > rolled.version,
        5000,
        `move resolved #${i}`,
      );
      latestSnap = resolved.snapshot?.game ?? resolved.snapshot ?? latestSnap;
    }
    turnsPlayed += 1;
  }

  assert(turnsPlayed >= 4, `expected at least 4 WS turns played, got ${turnsPlayed}`);
  console.log(`  [OK] Played ${turnsPlayed} live multiplayer turns over WebSocket cleanly!`);

  hConn.ws.close();
  gConn.ws.close();
  console.log('[verify-live] ALL LIVE CHECKS PASSED!');
}

main().catch((err) => {
  console.error('[verify-live] FAILED:', err);
  process.exit(1);
});
