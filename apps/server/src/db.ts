import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface SessionRecord {
  sessionToken: string;
  playerId: string;
  nickname: string;
  csrfToken: string;
  createdAt: number;
  updatedAt: number;
}

export interface RoomRecord {
  code: string;
  roomId: string;
  mode: string;
  maxPlayers: number;
  status: string;
  hostPlayerId: string;
  rulesVersion: string;
  version: number;
  snapshotJson: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface IdempotencyRecord {
  scopeKey: string;
  requestId: string;
  paramsHash: string;
  responseJson: string;
  createdAt: number;
}

export class LudoDatabase {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        session_token TEXT PRIMARY KEY,
        player_id TEXT NOT NULL UNIQUE,
        nickname TEXT NOT NULL,
        csrf_token TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        room_id TEXT NOT NULL UNIQUE,
        mode TEXT NOT NULL,
        max_players INTEGER NOT NULL,
        status TEXT NOT NULL,
        host_player_id TEXT NOT NULL,
        rules_version TEXT NOT NULL,
        version INTEGER NOT NULL,
        snapshot_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rooms_status ON rooms(status);
      CREATE INDEX IF NOT EXISTS idx_rooms_expires ON rooms(expires_at);

      CREATE TABLE IF NOT EXISTS room_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        room_id TEXT NOT NULL,
        game_id TEXT,
        version INTEGER NOT NULL,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_room_events_room ON room_events(room_id, version);
      CREATE INDEX IF NOT EXISTS idx_room_events_created ON room_events(created_at);

      CREATE TABLE IF NOT EXISTS idempotency_keys (
        scope_key TEXT NOT NULL,
        request_id TEXT NOT NULL,
        params_hash TEXT NOT NULL,
        response_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (scope_key, request_id)
      );

      CREATE INDEX IF NOT EXISTS idx_idem_created ON idempotency_keys(created_at);
    `);
  }

  runTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Ignore rollback error if transaction already closed
      }
      throw err;
    }
  }

  getSessionByToken(sessionToken: string): SessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT session_token, player_id, nickname, csrf_token, created_at, updated_at
         FROM sessions WHERE session_token = ?`,
      )
      .get(sessionToken) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      sessionToken: String(row.session_token),
      playerId: String(row.player_id),
      nickname: String(row.nickname),
      csrfToken: String(row.csrf_token),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  upsertSession(record: SessionRecord): void {
    this.db
      .prepare(
        `INSERT INTO sessions (session_token, player_id, nickname, csrf_token, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_token) DO UPDATE SET
           nickname = excluded.nickname,
           csrf_token = excluded.csrf_token,
           updated_at = excluded.updated_at`,
      )
      .run(
        record.sessionToken,
        record.playerId,
        record.nickname,
        record.csrfToken,
        record.createdAt,
        record.updatedAt,
      );
  }

  saveRoom(record: RoomRecord): void {
    this.db
      .prepare(
        `INSERT INTO rooms (
           code, room_id, mode, max_players, status, host_player_id,
           rules_version, version, snapshot_json, created_at, updated_at, expires_at
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET
           status = excluded.status,
           host_player_id = excluded.host_player_id,
           version = excluded.version,
           snapshot_json = excluded.snapshot_json,
           updated_at = excluded.updated_at,
           expires_at = excluded.expires_at`,
      )
      .run(
        record.code,
        record.roomId,
        record.mode,
        record.maxPlayers,
        record.status,
        record.hostPlayerId,
        record.rulesVersion,
        record.version,
        record.snapshotJson,
        record.createdAt,
        record.updatedAt,
        record.expiresAt,
      );
  }

  getRoomByCode(code: string): RoomRecord | null {
    const row = this.db
      .prepare(
        `SELECT code, room_id, mode, max_players, status, host_player_id,
                rules_version, version, snapshot_json, created_at, updated_at, expires_at
         FROM rooms WHERE code = ?`,
      )
      .get(code) as Record<string, unknown> | undefined;
    return row ? this.mapRoom(row) : null;
  }

  listActiveRooms(): RoomRecord[] {
    const rows = this.db
      .prepare(
        `SELECT code, room_id, mode, max_players, status, host_player_id,
                rules_version, version, snapshot_json, created_at, updated_at, expires_at
         FROM rooms WHERE status IN ('waiting', 'playing', 'finished')`,
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRoom(r));
  }

  deleteRoom(code: string): void {
    this.db.prepare('DELETE FROM rooms WHERE code = ?').run(code);
  }

  appendEvent(params: {
    roomId: string;
    gameId: string | null;
    version: number;
    eventType: string;
    payloadJson: string;
    createdAt: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO room_events (room_id, game_id, version, event_type, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        params.roomId,
        params.gameId,
        params.version,
        params.eventType,
        params.payloadJson,
        params.createdAt,
      );
  }

  getIdempotency(scopeKey: string, requestId: string): IdempotencyRecord | null {
    const row = this.db
      .prepare(
        `SELECT scope_key, request_id, params_hash, response_json, created_at
         FROM idempotency_keys WHERE scope_key = ? AND request_id = ?`,
      )
      .get(scopeKey, requestId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      scopeKey: String(row.scope_key),
      requestId: String(row.request_id),
      paramsHash: String(row.params_hash),
      responseJson: String(row.response_json),
      createdAt: Number(row.created_at),
    };
  }

  saveIdempotency(record: IdempotencyRecord): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO idempotency_keys (scope_key, request_id, params_hash, response_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        record.scopeKey,
        record.requestId,
        record.paramsHash,
        record.responseJson,
        record.createdAt,
      );
  }

  pruneExpired(now: number, eventRetentionMs = 24 * 60 * 60 * 1000): number {
    const cutoff = now - eventRetentionMs;
    const res1 = this.db.prepare('DELETE FROM room_events WHERE created_at < ?').run(cutoff);
    this.db.prepare('DELETE FROM idempotency_keys WHERE created_at < ?').run(cutoff);
    this.db.prepare(`DELETE FROM rooms WHERE status IN ('closed', 'aborted') AND updated_at < ?`).run(cutoff);
    return Number(res1.changes ?? 0);
  }

  close(): void {
    this.db.close();
  }

  private mapRoom(row: Record<string, unknown>): RoomRecord {
    return {
      code: String(row.code),
      roomId: String(row.room_id),
      mode: String(row.mode),
      maxPlayers: Number(row.max_players),
      status: String(row.status),
      hostPlayerId: String(row.host_player_id),
      rulesVersion: String(row.rules_version),
      version: Number(row.version),
      snapshotJson: String(row.snapshot_json),
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
      expiresAt: Number(row.expires_at),
    };
  }
}
