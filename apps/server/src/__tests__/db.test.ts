import { describe, expect, it } from 'vitest';
import { LudoDatabase } from '../db.js';
import { RATE_LIMITS, SlidingWindowLimiter } from '../rateLimit.js';
import { hashParams, isOriginAllowed, maskIdentifier, parseAllowedOrigins } from '../security.js';

describe('LudoDatabase (node:sqlite)', () => {
  it('persists sessions, rooms, events, and idempotency keys atomically', () => {
    const db = new LudoDatabase(':memory:');
    const now = 1_700_000_000_000;

    db.upsertSession({
      sessionToken: 'tok_1',
      playerId: 'p_1',
      nickname: '海鸥船长',
      csrfToken: 'csrf_1',
      createdAt: now,
      updatedAt: now,
    });
    expect(db.getSessionByToken('tok_1')?.playerId).toBe('p_1');

    db.runTransaction(() => {
      db.saveRoom({
        code: '6K3J7P',
        roomId: 'r_1',
        mode: 'express',
        maxPlayers: 2,
        status: 'waiting',
        hostPlayerId: 'p_1',
        rulesVersion: 'islands-2',
        version: 1,
        snapshotJson: JSON.stringify({ version: 1 }),
        createdAt: now,
        updatedAt: now,
        expiresAt: now + 900_000,
      });
      db.appendEvent({
        roomId: 'r_1',
        gameId: null,
        version: 1,
        eventType: 'roomChanged',
        payloadJson: JSON.stringify({ ok: true }),
        createdAt: now,
      });
      db.saveIdempotency({
        scopeKey: 'p_1:r_1',
        requestId: 'req-1',
        paramsHash: hashParams({ a: 1 }),
        responseJson: JSON.stringify({ code: '6K3J7P' }),
        createdAt: now,
      });
    });

    expect(db.getRoomByCode('6K3J7P')?.version).toBe(1);
    expect(db.listActiveRooms()).toHaveLength(1);
    expect(db.getIdempotency('p_1:r_1', 'req-1')?.paramsHash).toBe(hashParams({ a: 1 }));

    const pruned = db.pruneExpired(now + 25 * 60 * 60 * 1000);
    expect(pruned).toBe(1);
    expect(db.getIdempotency('p_1:r_1', 'req-1')).toBeNull();
    db.close();
  });

  it('rolls back failed transactions cleanly', () => {
    const db = new LudoDatabase(':memory:');
    const now = 1_700_000_000_000;
    expect(() =>
      db.runTransaction(() => {
        db.saveRoom({
          code: 'AB23CD',
          roomId: 'r_fail',
          mode: 'express',
          maxPlayers: 2,
          status: 'waiting',
          hostPlayerId: 'p_1',
          rulesVersion: 'islands-2',
          version: 1,
          snapshotJson: '{}',
          createdAt: now,
          updatedAt: now,
          expiresAt: now + 1000,
        });
        throw new Error('forced rollback');
      }),
    ).toThrow('forced rollback');

    expect(db.getRoomByCode('AB23CD')).toBeNull();
    db.close();
  });
});

describe('SlidingWindowLimiter & security helpers', () => {
  it('enforces sliding window limits', () => {
    const limiter = new SlidingWindowLimiter();
    const t0 = 100_000;
    for (let i = 0; i < RATE_LIMITS.createRoom.max; i++) {
      expect(limiter.allow('ip:1', RATE_LIMITS.createRoom, t0 + i * 10)).toBe(true);
    }
    expect(limiter.allow('ip:1', RATE_LIMITS.createRoom, t0 + 1000)).toBe(false);
    expect(limiter.allow('ip:1', RATE_LIMITS.createRoom, t0 + 61_000)).toBe(true);
  });

  it('checks origin and masks identifiers', () => {
    const allowed = parseAllowedOrigins('https://play.example.com');
    expect(isOriginAllowed({ origin: 'https://play.example.com' }, allowed)).toBe(true);
    expect(isOriginAllowed({ origin: 'https://evil.example.com' }, allowed)).toBe(false);
    expect(isOriginAllowed({ origin: 'http://10.71.218.53:8088', host: '10.71.218.53:8088' }, new Set())).toBe(true);
    expect(maskIdentifier('player_123456')).toBe('pla…456');
  });
});
