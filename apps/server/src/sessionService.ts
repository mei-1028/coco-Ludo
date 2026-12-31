import '@fastify/cookie';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { LudoDatabase, SessionRecord } from './db.js';
import { randomToken } from './security.js';

export const SESSION_COOKIE_NAME = 'ludo_sid';
export const CSRF_HEADER_NAME = 'x-ludo-csrf';

const TEMP_CALLSIGNS = [
  '云海邮差',
  '海风航手',
  '晴空机长',
  '灯塔领航',
  '晨曦信使',
  '浪花飞手',
  '珊瑚邮员',
  '松风巡航',
];

export function generateTempNickname(seed: string): string {
  let acc = 0;
  for (let i = 0; i < seed.length; i++) {
    acc = (acc * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const base = TEMP_CALLSIGNS[acc % TEMP_CALLSIGNS.length] ?? '云海邮差';
  const suffix = String((acc % 90) + 10);
  return `${base}${suffix}`;
}

export class SessionService {
  constructor(
    private readonly db: LudoDatabase,
    private readonly cookieSecure: boolean,
  ) {}

  getFromRequest(req: FastifyRequest): SessionRecord | null {
    const token = req.cookies?.[SESSION_COOKIE_NAME];
    if (!token || typeof token !== 'string' || token.length > 128) {
      return null;
    }
    return this.db.getSessionByToken(token);
  }

  getFromRawCookieHeader(cookieHeader: string | undefined): SessionRecord | null {
    if (!cookieHeader) return null;
    const parts = cookieHeader.split(';');
    for (const part of parts) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k !== SESSION_COOKIE_NAME) continue;
      const rawVal = part.slice(idx + 1).trim();
      try {
        const token = decodeURIComponent(rawVal);
        return this.db.getSessionByToken(token);
      } catch {
        return this.db.getSessionByToken(rawVal);
      }
    }
    return null;
  }

  ensureSession(req: FastifyRequest, reply: FastifyReply, preferredNickname?: string): SessionRecord {
    const now = Date.now();
    const existing = this.getFromRequest(req);
    if (existing) {
      if (preferredNickname && preferredNickname !== existing.nickname) {
        const updated: SessionRecord = {
          ...existing,
          nickname: preferredNickname,
          updatedAt: now,
        };
        this.db.upsertSession(updated);
        this.attachCookie(reply, updated.sessionToken);
        return updated;
      }
      return existing;
    }

    const sessionToken = randomToken(24);
    const playerId = `p_${randomToken(9)}`;
    const csrfToken = randomToken(18);
    const nickname = preferredNickname || generateTempNickname(playerId);
    const record: SessionRecord = {
      sessionToken,
      playerId,
      nickname,
      csrfToken,
      createdAt: now,
      updatedAt: now,
    };
    this.db.upsertSession(record);
    this.attachCookie(reply, sessionToken);
    return record;
  }

  updateNickname(session: SessionRecord, nickname: string): SessionRecord {
    if (session.nickname === nickname) return session;
    const updated: SessionRecord = {
      ...session,
      nickname,
      updatedAt: Date.now(),
    };
    this.db.upsertSession(updated);
    return updated;
  }

  verifyCsrf(req: FastifyRequest, session: SessionRecord): boolean {
    const header = req.headers[CSRF_HEADER_NAME];
    const token = Array.isArray(header) ? header[0] : header;
    return typeof token === 'string' && token.length > 0 && token === session.csrfToken;
  }

  private attachCookie(reply: FastifyReply, sessionToken: string): void {
    reply.setCookie(SESSION_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.cookieSecure,
      path: '/',
      maxAge: 30 * 24 * 60 * 60,
    });
  }
}
