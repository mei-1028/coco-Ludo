#!/usr/bin/env node
/**
 * Headless Chrome CDP UI verifier & mobile screenshot capture (390x844 & 320x568).
 * Usage: node scripts/verify-ui-cdp.mjs http://127.0.0.1:8088 ./out-screenshots
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(new URL('../apps/server/package.json', import.meta.url));
const WebSocket = require('ws');

const BASE = (process.argv[2] || 'http://127.0.0.1:8088').replace(/\/+$/, '');
const OUT_DIR = process.argv[3] || join(process.cwd(), '.verify-screenshots');
mkdirSync(OUT_DIR, { recursive: true });

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
if (!CHROME) {
  console.error('No Chrome/Edge binary found');
  process.exit(1);
}

const DEBUG_PORT = 19222 + Math.floor(Math.random() * 500);
const userDataDir = join(OUT_DIR, '_chrome_profile');
mkdirSync(userDataDir, { recursive: true });

const chrome = spawn(
  CHROME,
  [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${userDataDir}`,
    'about:blank',
  ],
  { stdio: 'ignore' },
);

async function waitForDevTools() {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      if (r.ok) {
        const list = await r.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for Chrome DevTools');
}

function createCdp(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const errors = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(msg.error.message));
        else p.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        const detail = msg.params?.exceptionDetails;
        errors.push(`PageException: ${detail?.text || ''} ${detail?.exception?.description || ''}`);
      } else if (msg.method === 'Log.entryAdded' && msg.params?.entry?.level === 'error') {
        errors.push(`ConsoleError: ${msg.params.entry.text}`);
      }
    });

    const send = (method, params = {}) =>
      new Promise((res, rej) => {
        const id = nextId++;
        pending.set(id, { resolve: res, reject: rej });
        ws.send(JSON.stringify({ id, method, params }));
      });

    ws.on('open', () => resolve({ ws, send, errors }));
    ws.on('error', reject);
  });
}

async function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function evalJs(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    throw new Error(`Eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
  }
  return res.result?.value;
}

async function snap(cdp, name) {
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const filePath = join(OUT_DIR, `${name}.png`);
  writeFileSync(filePath, Buffer.from(data, 'base64'));
  console.log(`  [SHOT] ${filePath}`);
}

async function setViewport(cdp, width, height) {
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 2,
    mobile: true,
  });
}

async function checkRoute(cdp, route, shotName, width = 390, height = 844) {
  await setViewport(cdp, width, height);
  await cdp.send('Page.navigate', { url: `${BASE}${route}` });
  await sleep(1200);
  const metrics = await evalJs(
    cdp,
    `(() => ({
      title: document.title,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      bodyLen: (document.body.innerText || '').trim().length,
      svgCount: document.querySelectorAll('svg').length
    }))()`,
  );
  console.log(`  [CHECK ${width}x${height}] ${route} ->`, metrics);
  if (metrics.bodyLen < 5 || metrics.svgCount < 3) {
    throw new Error(`Route ${route} did not render expected Ludo UI (bodyLen=${metrics.bodyLen}, svgCount=${metrics.svgCount})`);
  }
  if (metrics.scrollWidth > metrics.innerWidth + 2) {
    throw new Error(`Horizontal overflow on ${route} (${width}x${height}): scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`);
  }
  if (shotName) await snap(cdp, shotName);
}

async function main() {
  try {
    const wsUrl = await waitForDevTools();
    const cdp = await createCdp(wsUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');

    // 1. Islands Home (390x844)
    await checkRoute(cdp, '/', '01-islands-home-390', 390, 844);
    // 2. Islands Practice (390x844 & 320x568) + interactive roll check
    await checkRoute(cdp, '/practice', '02-islands-practice-390', 390, 844);
    const practiceClicked = await evalJs(
      cdp,
      `(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const skip = btns.find((b) => /跳过/.test(b.innerText || ''));
        if (skip) skip.click();
        return Boolean(skip);
      })()`,
    );
    await sleep(400);
    const islandsRolled = await evalJs(
      cdp,
      `(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const roll = btns.find((b) => /掷骰/.test(b.innerText || '') && !b.disabled);
        if (roll) roll.click();
        return Boolean(roll);
      })()`,
    );
    await sleep(600);
    console.log('  [INTERACT Islands] skippedTutorial=', practiceClicked, 'clickedRoll=', islandsRolled);
    await snap(cdp, '02b-islands-after-roll-390');
    await checkRoute(cdp, '/practice', '03-islands-practice-320', 320, 568);

    // 3. Trade Home (390x844)
    await checkRoute(cdp, '/trade', '04-trade-home-390', 390, 844);
    // 4. Trade Game (390x844 & 320x568) + interactive dual-dice roll & localStorage save check
    await checkRoute(cdp, '/trade/play', '05-trade-game-390', 390, 844);
    const tradeRolled = await evalJs(
      cdp,
      `(() => {
        const btns = Array.from(document.querySelectorAll('button'));
        const roll = btns.find((b) => /掷双骰|掷骰/.test(b.innerText || '') && !b.disabled);
        if (roll) roll.click();
        return Boolean(roll);
      })()`,
    );
    await sleep(700);
    const tradeSavePresent = await evalJs(
      cdp,
      `(() => Boolean(localStorage.getItem('ludo:trade-2:save')))()`,
    );
    console.log('  [INTERACT Trade] clickedRoll=', tradeRolled, 'localStorageSaved=', tradeSavePresent);
    await snap(cdp, '05b-trade-after-roll-390');
    await checkRoute(cdp, '/trade/play', '06-trade-game-320', 320, 568);

    if (cdp.errors.length > 0) {
      throw new Error(`Browser errors detected:\n${cdp.errors.join('\n')}`);
    }
    console.log('[verify-ui-cdp] ALL UI & RESPONSIVE CHECKS PASSED WITH 0 ERRORS!');
    cdp.ws.close();
  } finally {
    chrome.kill();
  }
}

main().catch((err) => {
  console.error('[verify-ui-cdp] FAILED:', err);
  process.exit(1);
});
