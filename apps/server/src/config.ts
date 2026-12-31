import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllowedOrigins } from './security.js';

export interface ServerTimersConfig {
  autoRollMs: number;
  turnTimeoutMs: number;
  disconnectTakeoverMs: number;
  abandonMs: number;
  lobbyIdleMs: number;
  settlementIdleMs: number;
  pingIntervalMs: number;
  pingTimeoutMs: number;
  botActionDelayMs: number;
  tickIntervalMs: number;
}

export interface ServerConfig {
  host: string;
  port: number;
  dbPath: string;
  webDistDir: string | null;
  allowedOrigins: Set<string>;
  cookieSecure: boolean;
  timers: ServerTimersConfig;
}

export const DEFAULT_TIMERS: ServerTimersConfig = {
  autoRollMs: 5_000,
  turnTimeoutMs: 20_000,
  disconnectTakeoverMs: 60_000,
  abandonMs: 180_000,
  lobbyIdleMs: 15 * 60_000,
  settlementIdleMs: 10 * 60_000,
  pingIntervalMs: 15_000,
  pingTimeoutMs: 45_000,
  botActionDelayMs: 450,
  tickIntervalMs: 500,
};

function detectDefaultWebDistDir(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '../../web/dist'),
    resolve(here, '../../../apps/web/dist'),
    resolve(process.cwd(), 'apps/web/dist'),
    resolve(process.cwd(), '../web/dist'),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'index.html'))) {
      return dir;
    }
  }
  return null;
}

export function loadServerConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const envWebDist = process.env.WEB_DIST_DIR?.trim();
  const webDistDir =
    overrides.webDistDir !== undefined
      ? overrides.webDistDir
      : envWebDist && existsSync(resolve(envWebDist, 'index.html'))
        ? envWebDist
        : detectDefaultWebDistDir();

  return {
    host: overrides.host ?? process.env.HOST ?? '0.0.0.0',
    port: overrides.port ?? Number(process.env.PORT ?? 8088),
    dbPath: overrides.dbPath ?? process.env.DB_PATH ?? resolve(process.cwd(), 'data/ludo.db'),
    webDistDir,
    allowedOrigins: overrides.allowedOrigins ?? parseAllowedOrigins(process.env.ALLOWED_ORIGINS),
    cookieSecure:
      overrides.cookieSecure !== undefined
        ? overrides.cookieSecure
        : process.env.COOKIE_SECURE === 'true',
    timers: {
      ...DEFAULT_TIMERS,
      ...(overrides.timers ?? {}),
    },
  };
}
