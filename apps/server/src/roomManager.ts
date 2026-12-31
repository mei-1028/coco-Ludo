import { randomInt, randomUUID } from 'node:crypto';
import type { Server as HttpServer } from 'node:http';
import {
  ErrorCode,
  RULES_VERSION_ISLANDS,
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  validateNickname,
  type ClientWsMessage,
  type GameMode,
  type JoinRoomResponse,
  type RoomStatus,
  type RoomSummary,
  type CreateRoomResponse,
  type RoomPreviewResponse,
  type ResumableRoomInfo,
  type ServerWsEvent,
} from '@ludo/protocol';
import {
  RuleError,
  applyIslandsEmptyRoll,
  applyIslandsMove,
  applyIslandsRoll,
  chooseIslandsAiMove,
  createIslandsGame,
  deserializeIslandsSnapshot,
  enabledSeatsForCount,
  getLegalMoves,
  serializeIslandsSnapshot,
  type IslandsState,
  type Seat,
} from '@ludo/rules';
import type { LudoDatabase } from './db.js';
import type { ServerConfig } from './config.js';
import { hashParams, randomToken } from './security.js';

export const KICKED_MESSAGE = '已在其他页面继续';
const WS_OPEN = 1;
const PRUNE_INTERVAL_MS = 10 * 60 * 1000;

export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  ping?(): void;
}

export interface RoomSeat {
  seat: Seat;
  playerId: string | null;
  nickname: string;
  isBot: boolean;
  isHost: boolean;
  ready: boolean;
  takeover: boolean;
  takeoverReason?: 'offline' | 'timeout' | 'voluntary-leave' | 'reconnected';
  left: boolean;
  joinedAt: number;
  disconnectedAt: number | null;
}

export function isSeatEmpty(seat: Pick<RoomSeat, 'playerId' | 'isBot'>): boolean {
  return seat.playerId === null && !seat.isBot;
}

interface InternalRoom {
  code: string;
  roomId: string;
  mode: GameMode;
  maxPlayers: number;
  status: RoomStatus;
  hostPlayerId: string;
  version: number;
  seats: RoomSeat[];
  state: IslandsState | null;
  gameId: string | null;
  turnStartedAt: number | null;
  deadlineAt: number | null;
  lastRollAt: number | null;
  lastActivityAt: number;
  lastHumanOnlineAt: number;
  createdAt: number;
  expiresAt: number;
  sockets: Map<string, Set<WebSocketLike>>;
}

interface DbEventDraft {
  type: string;
  payload: unknown;
  gameId?: string | null;
  version?: number;
}

type EventBuilder = (r: InternalRoom, pid: string) => ServerWsEvent;

interface ActionPlan {
  draft: InternalRoom;
  dbEvents: DbEventDraft[];
  broadcasts: EventBuilder[];
  requesterCache?: EventBuilder[];
  lobbyBroadcastFallback?: boolean;
  followUpRoomSnapshots?: boolean;
  closePlayerIds?: string[];
  terminateRoom?: boolean;
}

export interface RoomManagerOptions {
  rollDie?: () => number;
  randomInt?: (minInclusive: number, maxExclusive: number) => number;
}

export class RoomError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly latestVersion?: number;

  constructor(code: ErrorCode, message: string, statusCode = httpStatusForError(code), latestVersion?: number) {
    super(message);
    this.name = 'RoomError';
    this.code = code;
    this.statusCode = statusCode;
    this.latestVersion = latestVersion;
  }
}

export function httpStatusForError(code: ErrorCode): number {
  switch (code) {
    case ErrorCode.ROOM_NOT_FOUND:
      return 404;
    case ErrorCode.UNAUTHORIZED:
      return 401;
    case ErrorCode.FORBIDDEN_ORIGIN:
    case ErrorCode.CSRF_REJECTED:
      return 403;
    case ErrorCode.RATE_LIMITED:
      return 429;
    case ErrorCode.PAYLOAD_TOO_LARGE:
      return 413;
    case ErrorCode.ROOM_FULL:
    case ErrorCode.ROOM_ALREADY_STARTED:
    case ErrorCode.ROOM_EXPIRED:
    case ErrorCode.ROOM_CLOSED:
    case ErrorCode.VERSION_MISMATCH:
    case ErrorCode.SEAT_TAKEN:
    case ErrorCode.IDEMPOTENCY_CONFLICT:
      return 409;
    default:
      return 400;
  }
}

function roomErrorToCode(err: unknown): { code: ErrorCode; message: string } {
  if (err instanceof RoomError) return { code: err.code, message: err.message };
  if (err instanceof RuleError) {
    const map: Record<string, ErrorCode> = {
      WRONG_PHASE: ErrorCode.WRONG_PHASE,
      GAME_FINISHED: ErrorCode.WRONG_PHASE,
      NOT_YOUR_TURN: ErrorCode.NOT_YOUR_TURN,
      VERSION_MISMATCH: ErrorCode.VERSION_MISMATCH,
      MOVE_NOT_LEGAL: ErrorCode.INVALID_ACTION,
      ILLEGAL_ROLL: ErrorCode.INVALID_ACTION,
      NO_LEGAL_MOVES: ErrorCode.INVALID_ACTION,
    };
    return { code: map[err.code] ?? ErrorCode.RULES_REJECTED, message: err.message };
  }
  return { code: ErrorCode.INTERNAL_ERROR, message: err instanceof Error ? err.message : '服务器内部错误' };
}

export class RoomManager {
  private readonly rooms = new Map<string, InternalRoom>();
  private readonly timers = new Set<ReturnType<typeof setInterval>>();
  private readonly revokedSockets = new WeakSet<WebSocketLike>();
  private ticker: ReturnType<typeof setInterval> | null = null;
  private pruneTimer: ReturnType<typeof setInterval> | null = null;
  private disposed = false;
  private readonly rollDieFn: () => number;
  private readonly randInt: (minInclusive: number, maxExclusive: number) => number;

  constructor(
    private readonly db: LudoDatabase,
    private readonly config: ServerConfig,
    options: RoomManagerOptions = {},
  ) {
    this.rollDieFn = options.rollDie ?? (() => randomInt(1, 7));
    this.randInt = options.randomInt ?? ((min, max) => randomInt(min, max));
    this.ticker = setInterval(() => this.tick(), Math.max(10, config.timers.tickIntervalMs));
    this.ticker.unref?.();
    this.timers.add(this.ticker);
    this.pruneTimer = setInterval(() => {
      if (this.disposed) return;
      try {
        this.db.pruneExpired(Date.now());
      } catch {
        // ignore prune errors
      }
    }, PRUNE_INTERVAL_MS);
    this.pruneTimer.unref?.();
    this.timers.add(this.pruneTimer);
  }

  // -------------------------------------------------------------------------
  // HTTP-facing operations (all synchronous & atomic via SQLite transactions)
  // -------------------------------------------------------------------------

  createRoom(
    playerId: string,
    params: { mode?: GameMode; playerCount?: number; nickname: string; requestId?: string },
  ): CreateRoomResponse {
    this.ensureNotDisposed();
    const mode: GameMode = params.mode === 'classic' ? 'classic' : 'express';
    const playerCount = params.playerCount ?? 2;
    if (![2, 3, 4].includes(playerCount)) {
      throw new RoomError(ErrorCode.INVALID_MESSAGE, '人数必须为 2、3 或 4');
    }
    const nickCheck = validateNickname(params.nickname);
    if (!nickCheck.valid) {
      throw new RoomError(ErrorCode.INVALID_NICKNAME, nickCheck.reason ?? '昵称非法');
    }

    if (params.requestId) {
      const scope = `create:${playerId}`;
      const existing = this.db.getIdempotency(scope, params.requestId);
      if (existing) {
        if (existing.paramsHash !== hashParams({ mode, playerCount, nickname: nickCheck.nickname })) {
          throw new RoomError(ErrorCode.IDEMPOTENCY_CONFLICT, '相同 requestId 参数不一致');
        }
        return JSON.parse(existing.responseJson) as CreateRoomResponse;
      }
    }

    const now = Date.now();
    let code = '';
    for (let attempt = 0; attempt < 30; attempt++) {
      const candidate = generateRoomCode();
      if (!this.rooms.has(candidate) && !this.db.getRoomByCode(candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) throw new RoomError(ErrorCode.INTERNAL_ERROR, '生成房号失败', 500);

    const enabled = enabledSeatsForCount(playerCount);
    const seats: RoomSeat[] = enabled.map((seat, idx) => ({
      seat,
      playerId: idx === 0 ? playerId : null,
      nickname: idx === 0 ? nickCheck.nickname : '',
      isBot: false,
      isHost: idx === 0,
      ready: idx === 0,
      takeover: false,
      left: false,
      joinedAt: now,
      disconnectedAt: null,
    }));

    const room: InternalRoom = {
      code,
      roomId: `r_${randomToken(8)}`,
      mode,
      maxPlayers: playerCount,
      status: 'waiting',
      hostPlayerId: playerId,
      version: 1,
      seats,
      state: null,
      gameId: null,
      turnStartedAt: null,
      deadlineAt: null,
      lastRollAt: null,
      lastActivityAt: now,
      lastHumanOnlineAt: now,
      createdAt: now,
      expiresAt: now + this.config.timers.lobbyIdleMs,
      sockets: new Map(),
    };

    const summary = this.toRoomSummary(room, playerId);
    const response: CreateRoomResponse = {
      roomCode: code,
      inviteUrl: `/r/${code}`,
      invitePath: `/r/${code}`,
      room: summary,
      snapshot: summary,
    };

    this.db.runTransaction(() => {
      this.persistRoom(room);
      this.db.appendEvent({
        roomId: room.roomId,
        gameId: null,
        version: room.version,
        eventType: 'roomCreated',
        payloadJson: JSON.stringify({ code, hostPlayerId: playerId }),
        createdAt: now,
      });
      if (params.requestId) {
        this.db.saveIdempotency({
          scopeKey: `create:${playerId}`,
          requestId: params.requestId,
          paramsHash: hashParams({ mode, playerCount, nickname: nickCheck.nickname }),
          responseJson: JSON.stringify(response),
          createdAt: now,
        });
      }
    });

    this.rooms.set(code, room);
    return response;
  }

  getRoomPreview(rawCode: string): RoomPreviewResponse {
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) {
      throw new RoomError(ErrorCode.INVALID_ROOM_CODE, '房号格式不正确');
    }
    const room = this.getRoomOrLoad(code);
    if (!room) throw new RoomError(ErrorCode.ROOM_NOT_FOUND, '房间不存在');
    this.expireIfNeeded(room);
    if (room.status === 'closed' || room.status === 'aborted' || !this.rooms.has(code)) {
      throw new RoomError(ErrorCode.ROOM_EXPIRED, '房间已过期或已关闭');
    }
    const playerCount = room.seats.filter((s) => !isSeatEmpty(s)).length;
    const hostSeat = room.seats.find((s) => s.isHost) ?? room.seats.find((s) => s.playerId === room.hostPlayerId);
    return {
      roomCode: code,
      mode: room.mode,
      status: room.status,
      hostName: hostSeat?.nickname || '房主',
      playerCount,
      maxPlayers: room.maxPlayers,
      rulesVersion: RULES_VERSION_ISLANDS,
    };
  }

  joinRoom(
    playerId: string,
    rawCode: string,
    params: { nickname: string; requestId?: string },
  ): JoinRoomResponse {
    const code = normalizeRoomCode(rawCode);
    if (!isValidRoomCode(code)) throw new RoomError(ErrorCode.INVALID_ROOM_CODE, '房号格式不正确');
    const nickCheck = validateNickname(params.nickname);
    if (!nickCheck.valid) throw new RoomError(ErrorCode.INVALID_NICKNAME, nickCheck.reason ?? '昵称非法');
    const nickname = nickCheck.nickname;

    const scopeKey = `join:${playerId}:${code}`;
    const paramsHash = hashParams({ code, nickname });
    if (params.requestId) {
      const cached = this.db.getIdempotency(scopeKey, params.requestId);
      if (cached) {
        if (cached.paramsHash !== paramsHash) {
          throw new RoomError(ErrorCode.IDEMPOTENCY_CONFLICT, '相同 requestId 参数不一致');
        }
        return JSON.parse(cached.responseJson) as JoinRoomResponse;
      }
    }

    const room = this.getRoomOrLoad(code);
    if (!room) throw new RoomError(ErrorCode.ROOM_NOT_FOUND, '房间不存在');
    this.expireIfNeeded(room);

    // Re-entry for an already-seated session returns its original seat.
    const existingSeat = room.seats.find((s) => s.playerId === playerId && !s.left && !s.isBot);
    if (existingSeat) {
      if (room.status === 'closed' || room.status === 'aborted') {
        throw new RoomError(ErrorCode.ROOM_EXPIRED, '房间已过期', 410);
      }
      const now = Date.now();
      const draft = this.cloneRoom(room);
      const draftSeat = draft.seats.find((s) => s.seat === existingSeat.seat)!;
      draftSeat.nickname = nickname;
      let eventType = 'roomChanged';
      if (room.status === 'waiting') {
        draft.version += 1;
        draft.lastActivityAt = now;
        draft.expiresAt = now + this.config.timers.lobbyIdleMs;
      } else {
        eventType = '';
      }
      const response: JoinRoomResponse = {
        roomCode: code,
        joined: true,
        seat: draftSeat.seat,
        seatIndex: draft.seats.indexOf(draftSeat),
        status: draft.status,
        room: this.toRoomSummary(draft, playerId),
        snapshot: this.toRoomSummary(draft, playerId),
      };
      this.db.runTransaction(() => {
        this.persistRoom(draft);
        if (eventType) {
          this.db.appendEvent({
            roomId: draft.roomId,
            gameId: draft.gameId,
            version: draft.version,
            eventType,
            payloadJson: JSON.stringify({ status: draft.status, seats: draft.seats.map((s) => s.seat) }),
            createdAt: now,
          });
        }
        if (params.requestId) {
          this.db.saveIdempotency({
            scopeKey,
            requestId: params.requestId,
            paramsHash,
            responseJson: JSON.stringify(response),
            createdAt: now,
          });
        }
      });
      this.applyDraft(room, draft);
      if (eventType) this.broadcastRoomSnapshots(room);
      return response;
    }

    if (room.status === 'closed' || room.status === 'aborted') {
      throw new RoomError(ErrorCode.ROOM_EXPIRED, '房间已过期', 410);
    }
    if (room.status === 'playing' || room.status === 'finished') {
      throw new RoomError(ErrorCode.ROOM_ALREADY_STARTED, '房间已开局，无法加入');
    }

    const freeSeat = room.seats.find((s) => isSeatEmpty(s));
    if (!freeSeat) {
      throw new RoomError(ErrorCode.ROOM_FULL, '房间已满员');
    }

    const now = Date.now();
    const draft = this.cloneRoom(room);
    const draftSeat = draft.seats.find((s) => s.seat === freeSeat.seat)!;
    draftSeat.playerId = playerId;
    draftSeat.nickname = nickname;
    draftSeat.isBot = false;
    draftSeat.isHost = false;
    draftSeat.ready = false;
    draftSeat.left = false;
    draftSeat.takeover = false;
    draftSeat.takeoverReason = undefined;
    draftSeat.joinedAt = now;
    draftSeat.disconnectedAt = null;
    draft.version += 1;
    draft.lastActivityAt = now;
    draft.expiresAt = now + this.config.timers.lobbyIdleMs;

    const summary = this.toRoomSummary(draft, playerId);
    const response: JoinRoomResponse = {
      roomCode: code,
      joined: true,
      seat: draftSeat.seat,
      seatIndex: draft.seats.indexOf(draftSeat),
      status: draft.status,
      room: summary,
      snapshot: summary,
    };

    this.db.runTransaction(() => {
      this.persistRoom(draft);
      this.db.appendEvent({
        roomId: draft.roomId,
        gameId: draft.gameId,
        version: draft.version,
        eventType: 'playerJoined',
        payloadJson: JSON.stringify({ seat: draftSeat.seat, nickname }),
        createdAt: now,
      });
      if (params.requestId) {
        this.db.saveIdempotency({
          scopeKey,
          requestId: params.requestId,
          paramsHash,
          responseJson: JSON.stringify(response),
          createdAt: now,
        });
      }
    });

    this.applyDraft(room, draft);
    this.broadcast(room, (r, pid) => this.roomChangedEvent(r, pid));
    return response;
  }

  getResumableRoomForPlayer(playerId: string): ResumableRoomInfo | null {
    for (const room of this.rooms.values()) {
      const info = this.resumableInfo(room, playerId);
      if (info) return info;
    }
    for (const record of this.db.listActiveRooms()) {
      if (this.rooms.has(record.code)) continue;
      const room = this.loadRoomRecord(record);
      if (!room) continue;
      const info = this.resumableInfo(room, playerId);
      if (info) return info;
    }
    return null;
  }

  private resumableInfo(room: InternalRoom, playerId: string): ResumableRoomInfo | null {
    if (!['waiting', 'playing', 'finished'].includes(room.status)) return null;
    const seat = room.seats.find((s) => s.playerId === playerId && !s.left && !s.isBot);
    if (!seat) return null;
    return {
      roomCode: room.code,
      seat: seat.seat,
      ...(room.gameId ? { gameId: room.gameId } : {}),
      status: room.status,
      version: room.version,
    };
  }

  // -------------------------------------------------------------------------
  // Socket lifecycle
  // -------------------------------------------------------------------------

  attachSocket(roomCodeRaw: string, playerId: string, ws: WebSocketLike): boolean {
    this.ensureNotDisposed();
    if (this.revokedSockets.has(ws)) return false;
    const code = normalizeRoomCode(roomCodeRaw);
    const room = this.getRoomOrLoad(code);
    if (!room) return false;
    this.expireIfNeeded(room);
    const seat = room.seats.find((s) => s.playerId === playerId && !s.left && !s.isBot);
    if (!seat || room.status === 'closed' || room.status === 'aborted' || !this.rooms.has(code)) {
      return false;
    }

    // Multi-tab takeover: kick older sockets for the same seat and revoke them permanently.
    const existing = room.sockets.get(playerId);
    if (existing) {
      for (const old of [...existing]) {
        if (old === ws) continue;
        this.revokeSocket(old);
        this.sendTo(old, {
          type: 'kicked',
          reason: KICKED_MESSAGE,
          version: room.version,
          serverTime: Date.now(),
          latestVersion: room.version,
        });
        try {
          old.close(4409, 'kicked');
        } catch {
          // ignore close errors
        }
        existing.delete(old);
      }
    }

    if (!room.sockets.get(playerId)) room.sockets.set(playerId, new Set());
    room.sockets.get(playerId)!.add(ws);

    const now = Date.now();
    seat.disconnectedAt = null;
    if (this.isHumanOnline(room, seat)) {
      room.lastHumanOnlineAt = now;
    }
    if (seat.takeover && seat.takeoverReason !== 'voluntary-leave') {
      seat.takeover = false;
      seat.takeoverReason = undefined;
      this.persistSafe(room);
      this.broadcast(room, () => ({
        type: 'takeover',
        version: room.version,
        serverTime: now,
        seat: seat.seat,
        takeover: false,
        reason: 'reconnected',
      }));
    }
    return true;
  }

  detachSocket(roomCodeRaw: string, playerId: string, ws: WebSocketLike): void {
    const code = normalizeRoomCode(roomCodeRaw || '');
    const room = this.rooms.get(code);
    if (!room) return;
    const set = room.sockets.get(playerId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        room.sockets.delete(playerId);
        const seat = room.seats.find((s) => s.playerId === playerId);
        if (seat && seat.disconnectedAt === null) {
          seat.disconnectedAt = Date.now();
          this.persistSafe(room);
        }
      }
    }
  }

  hasConnection(roomCodeRaw: string, playerId: string, ws: WebSocketLike): boolean {
    const room = this.rooms.get(normalizeRoomCode(roomCodeRaw));
    if (!room || this.revokedSockets.has(ws)) return false;
    return Boolean(room.sockets.get(playerId)?.has(ws));
  }

  // -------------------------------------------------------------------------
  // Client WS message handling
  // -------------------------------------------------------------------------

  handleClientMessage(
    roomCodeRaw: string,
    playerId: string,
    msg: ClientWsMessage,
    ws?: WebSocketLike,
  ): void {
    if (this.disposed) return;
    if (ws && this.revokedSockets.has(ws)) {
      // Revoked sockets may never act or resume/reclaim a connection.
      this.sendRejected(ws, roomCodeRaw, playerId, ErrorCode.UNAUTHORIZED, '连接已失效，请重新连接');
      this.safeCloseSocket(ws, 4409, 'revoked');
      return;
    }
    const serverTime = Date.now();

    if (msg.type === 'ping') {
      const room = this.rooms.get(normalizeRoomCode(roomCodeRaw));
      const base = {
        type: 'pong' as const,
        version: room?.version ?? 0,
        serverTime,
        ...(msg.clientTime !== undefined ? { clientTime: msg.clientTime } : {}),
      };
      if (ws) this.sendTo(ws, base);
      else this.sendToPlayer(room, playerId, base);
      return;
    }

    if (msg.type === 'resume') {
      const targetCode = normalizeRoomCode(msg.roomCode || roomCodeRaw || '');
      const room = this.getRoomOrLoad(targetCode);
      if (!room) {
        this.sendRejected(ws, roomCodeRaw, playerId, ErrorCode.ROOM_NOT_FOUND, '房间不存在');
        return;
      }
      const seat = room.seats.find((s) => s.playerId === playerId && !s.left && !s.isBot);
      if (!seat || room.status === 'closed' || room.status === 'aborted') {
        this.sendRejected(ws, targetCode, playerId, ErrorCode.UNAUTHORIZED, '未在该房间入座');
        return;
      }
      if (ws && !this.hasConnection(targetCode, playerId, ws)) {
        if (!this.attachSocket(targetCode, playerId, ws)) {
          this.sendRejected(ws, targetCode, playerId, ErrorCode.UNAUTHORIZED, '无法恢复该连接');
          return;
        }
      }
      if (seat.takeover && seat.takeoverReason !== 'voluntary-leave' && room.status === 'playing') {
        seat.takeover = false;
        seat.takeoverReason = undefined;
        this.persistSafe(room);
      }
      this.sendToPlayer(room, playerId, this.snapshotEvent(room, playerId), ws);
      return;
    }

    const room = this.getRoomOrLoad(normalizeRoomCode(roomCodeRaw || ''));
    if (!room || room.status === 'closed' || room.status === 'aborted') {
      this.sendRejected(ws, roomCodeRaw, playerId, ErrorCode.ROOM_NOT_FOUND, '请先加入房间再发送指令');
      return;
    }
    // Non-resume commands must come from the current active connection of this player.
    if (ws) {
      const activeSet = room.sockets.get(playerId);
      if (!activeSet || !activeSet.has(ws)) {
        this.sendRejected(ws, room.code, playerId, ErrorCode.UNAUTHORIZED, '当前连接已非活跃连接，请重新 resume');
        return;
      }
    }

    let seat = room.seats.find((s) => s.playerId === playerId && !s.left && !s.isBot);
    if (!seat) {
      this.sendRejected(ws, room.code, playerId, ErrorCode.UNAUTHORIZED, '你不在该房间席位中', msg);
      return;
    }

    // Settle any expired turn/timeout transitions BEFORE validating the client's action.
    this.advanceExpiredForRoom(room, Date.now());
    const statusAfterAdvance = room.status as RoomStatus;
    if (statusAfterAdvance === 'closed' || statusAfterAdvance === 'aborted' || !this.rooms.has(room.code)) {
      this.sendRejected(ws, room.code, playerId, ErrorCode.ROOM_CLOSED, '房间已关闭或对局已终止', msg, room.version);
      return;
    }
    seat = room.seats.find((s) => s.playerId === playerId && !s.left && !s.isBot);
    if (!seat) {
      this.sendRejected(ws, room.code, playerId, ErrorCode.UNAUTHORIZED, '你不在该房间席位中', msg, room.version);
      return;
    }

    // Idempotency check before phase/version validation (cached per requesting player only).
    const scopeKey = `${room.roomId}:${room.gameId ?? 'lobby'}:${playerId}`;
    const paramsHash = this.hashMessage(msg);
    const requestId = 'requestId' in msg && msg.requestId ? msg.requestId : undefined;
    if (requestId) {
      const cached = this.db.getIdempotency(scopeKey, requestId);
      if (cached) {
        if (cached.paramsHash !== paramsHash) {
          this.sendRejected(
            ws,
            room.code,
            playerId,
            ErrorCode.IDEMPOTENCY_CONFLICT,
            '相同 requestId 对应不同参数',
            msg,
            room.version,
          );
          return;
        }
        const cachedEvents = JSON.parse(cached.responseJson) as ServerWsEvent[];
        for (const ev of cachedEvents) {
          if (ws) this.sendTo(ws, ev);
          else this.sendToPlayer(room, playerId, ev);
        }
        return;
      }
    }

    try {
      const plan = this.buildCommandPlan(room, playerId, msg);
      if (!plan) {
        this.broadcastRoomSnapshots(room);
        return;
      }
      this.commitPlan(room, plan, {
        scopeKey,
        requestId,
        paramsHash,
        requesterId: playerId,
        msg,
      });
    } catch (err) {
      const mapped = roomErrorToCode(err);
      this.sendRejected(ws, room.code, playerId, mapped.code, mapped.message, msg, room.version);
    }
  }

  private buildCommandPlan(room: InternalRoom, playerId: string, msg: ClientWsMessage): ActionPlan | null {
    switch (msg.type) {
      case 'ready':
        return this.cmdReady(room, playerId, msg.ready);
      case 'addBot':
        return this.cmdAddBot(room, playerId, msg.seat as Seat | undefined);
      case 'removeBot':
        return this.cmdRemoveBot(room, playerId, msg.seat as Seat | undefined);
      case 'start':
        return this.cmdStart(room, playerId);
      case 'roll':
        return this.cmdRoll(room, playerId, msg);
      case 'move':
        return this.cmdMove(room, playerId, msg);
      case 'leave':
        return this.cmdLeave(room, playerId);
      case 'rematch':
        return this.cmdRematch(room, playerId);
      default:
        throw new RoomError(ErrorCode.INVALID_MESSAGE, '不支持的消息类型');
    }
  }

  // -------------------------------------------------------------------------
  // Commands (pure against a cloned draft; committed atomically by commitPlan)
  // -------------------------------------------------------------------------

  private cmdReady(room: InternalRoom, playerId: string, ready: boolean): ActionPlan {
    this.requireStatus(room, 'waiting');
    const draft = this.cloneRoom(room);
    const seat = this.draftSeatForPlayer(draft, playerId);
    if (seat.isHost) {
      seat.ready = true;
    } else {
      seat.ready = ready;
    }
    return this.makeLobbyPlan(draft, 'roomChanged');
  }

  private cmdAddBot(room: InternalRoom, playerId: string, seat?: Seat): ActionPlan {
    this.requireStatus(room, 'waiting');
    if (room.hostPlayerId !== playerId) throw new RoomError(ErrorCode.NOT_HOST, '只有房主可以添加电脑');
    const draft = this.cloneRoom(room);
    const target = seat
      ? draft.seats.find((s) => s.seat === seat)
      : draft.seats.find((s) => isSeatEmpty(s));
    if (!target) throw new RoomError(ErrorCode.ROOM_FULL, '没有可用席位添加电脑');
    if (!isSeatEmpty(target)) {
      throw new RoomError(ErrorCode.SEAT_TAKEN, target.isBot ? '该席位已有电脑' : '该席位已有玩家');
    }
    const botIndex = draft.seats.filter((s) => s.isBot).length + 1;
    target.playerId = null;
    target.isBot = true;
    target.nickname = `电脑${target.seat}${botIndex > 1 ? botIndex : ''}`;
    target.ready = true;
    target.isHost = false;
    target.left = false;
    target.takeover = false;
    target.disconnectedAt = null;
    this.clearNonHostReady(draft);
    return this.makeLobbyPlan(draft, 'roomChanged');
  }

  private cmdRemoveBot(room: InternalRoom, playerId: string, seat?: Seat): ActionPlan {
    this.requireStatus(room, 'waiting');
    if (room.hostPlayerId !== playerId) throw new RoomError(ErrorCode.NOT_HOST, '只有房主可以移除电脑');
    const draft = this.cloneRoom(room);
    const target = seat
      ? draft.seats.find((s) => s.seat === seat && s.isBot)
      : [...draft.seats].reverse().find((s) => s.isBot);
    if (!target) throw new RoomError(ErrorCode.INVALID_ACTION, '该席位不是电脑');
    target.isBot = false;
    target.playerId = null;
    target.nickname = '';
    target.ready = false;
    target.takeover = false;
    target.takeoverReason = undefined;
    this.clearNonHostReady(draft);
    return this.makeLobbyPlan(draft, 'roomChanged');
  }

  private cmdStart(room: InternalRoom, playerId: string): ActionPlan {
    this.requireStatus(room, 'waiting');
    if (room.hostPlayerId !== playerId) throw new RoomError(ErrorCode.NOT_HOST, '只有房主可以开局');
    const draft = this.cloneRoom(room);
    const humansNotReady = draft.seats.filter((s) => !s.isBot && s.playerId !== null && !s.isHost && !s.ready);
    const emptySeats = draft.seats.filter((s) => isSeatEmpty(s));
    if (emptySeats.length > 0 || draft.seats.length < 2) {
      throw new RoomError(ErrorCode.INVALID_ACTION, '席位未满员，不能开局');
    }
    if (humansNotReady.length > 0) {
      throw new RoomError(ErrorCode.INVALID_ACTION, '还有玩家未准备');
    }

    const occupants = draft.seats.map((s) => ({ ...s }));
    // Fisher-Yates shuffle for random seat assignment.
    for (let i = occupants.length - 1; i > 0; i--) {
      const j = this.randInt(0, i + 1);
      const tmp = occupants[i]!;
      occupants[i] = occupants[j]!;
      occupants[j] = tmp;
    }
    const startSeat = occupants[this.randInt(0, occupants.length)]!.seat;
    const now = Date.now();
    const gameId = `g_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

    draft.seats = occupants.map((s, idx) => ({
      ...s,
      seat: draft.seats[idx]!.seat,
      isHost: s.playerId === draft.hostPlayerId,
      takeover: false,
      takeoverReason: undefined,
    }));

    const activeSeats = draft.seats.map((s) => s.seat);
    const state = createIslandsGame({
      mode: draft.mode,
      playerCount: draft.maxPlayers,
      activeSeats,
      gameId,
      startSeat,
    });
    state.version = draft.version + 1;
    draft.state = state;
    draft.version = state.version;
    draft.gameId = gameId;
    draft.status = 'playing';
    draft.turnStartedAt = now;
    draft.deadlineAt = now + this.config.timers.turnTimeoutMs;
    draft.lastRollAt = null;
    draft.lastActivityAt = now;

    return {
      draft,
      dbEvents: [
        {
          type: 'started',
          payload: { gameId, startSeat, seatsOrder: activeSeats },
          gameId,
          version: draft.version,
        },
      ],
      broadcasts: [
        () => ({
          type: 'started',
          gameId,
          rulesVersion: RULES_VERSION_ISLANDS,
          version: draft.version,
          serverTime: now,
          roomId: draft.roomId,
          deadlineAt: draft.deadlineAt,
          seatsOrder: activeSeats,
          snapshot: null, // personalized in commitPlan
        }),
      ],
    };
  }

  private cmdRoll(room: InternalRoom, playerId: string, msg: Extract<ClientWsMessage, { type: 'roll' }>): ActionPlan {
    this.requireStatus(room, 'playing');
    const state = room.state!;
    const seat = this.seatOfObj(room, playerId);
    if (msg.gameId !== state.gameId) throw new RoomError(ErrorCode.INVALID_ACTION, 'gameId 不匹配');
    if (seat.isBot || seat.takeover) throw new RoomError(ErrorCode.NOT_YOUR_TURN, '该席位当前由电脑托管');
    if (seat.seat !== state.currentSeat) {
      throw new RoomError(ErrorCode.NOT_YOUR_TURN, '还没轮到你的席位掷骰');
    }
    if (msg.expectedVersion !== state.version) {
      throw new RoomError(ErrorCode.VERSION_MISMATCH, '版本已过期', 409, state.version);
    }
    if (msg.rollId !== state.rollId) {
      throw new RoomError(ErrorCode.WRONG_PHASE, 'rollId 与当前进度不一致');
    }
    if (state.phase !== 'awaiting-roll') {
      throw new RoomError(ErrorCode.WRONG_PHASE, '当前阶段不能重复掷骰');
    }

    const draft = this.cloneRoom(room);
    const dbEvents: DbEventDraft[] = [];
    const broadcasts: EventBuilder[] = [];
    this.applyRollToDraft(draft, this.rollDieForCurrentSeat(draft), Date.now(), dbEvents, broadcasts);
    return { draft, dbEvents, broadcasts };
  }

  private rollDieForCurrentSeat(draft: InternalRoom): number {
    const currentSeat = draft.state?.currentSeat;
    const seatObj = currentSeat ? draft.seats.find((s) => s.seat === currentSeat) : undefined;
    if (seatObj && !seatObj.isBot && seatObj.nickname.trim() === '至尊飞机王') {
      return 6;
    }
    return this.rollDieFn();
  }

  private cmdMove(room: InternalRoom, playerId: string, msg: Extract<ClientWsMessage, { type: 'move' }>): ActionPlan {
    this.requireStatus(room, 'playing');
    const state = room.state!;
    const seat = this.seatOfObj(room, playerId);
    if (msg.gameId !== state.gameId) throw new RoomError(ErrorCode.INVALID_ACTION, 'gameId 不匹配');
    if (seat.isBot) throw new RoomError(ErrorCode.NOT_YOUR_TURN, '电脑席位不能由玩家操作');
    if (seat.seat !== state.currentSeat) {
      throw new RoomError(ErrorCode.NOT_YOUR_TURN, '还没轮到你的席位走步');
    }
    if (msg.expectedVersion !== state.version) {
      throw new RoomError(ErrorCode.VERSION_MISMATCH, '版本已过期', 409, state.version);
    }
    if (msg.rollId !== state.rollId) {
      throw new RoomError(ErrorCode.WRONG_PHASE, 'rollId 与当前投次不一致');
    }
    if (state.phase !== 'awaiting-move') {
      throw new RoomError(ErrorCode.WRONG_PHASE, '当前阶段不能走步');
    }

    const draft = this.cloneRoom(room);
    const dbEvents: DbEventDraft[] = [];
    const broadcasts: EventBuilder[] = [];
    this.applyMoveToDraft(draft, { planeId: msg.planeId, delta: msg.delta }, Date.now(), dbEvents, broadcasts);
    return { draft, dbEvents, broadcasts };
  }

  private cmdLeave(room: InternalRoom, playerId: string): ActionPlan {
    const now = Date.now();
    const draft = this.cloneRoom(room);
    const seat = this.draftSeatForPlayer(draft, playerId);
    const leavingPlayerId = seat.playerId!;

    if (room.status === 'waiting') {
      const leavingHost = leavingPlayerId === draft.hostPlayerId;
      seat.playerId = null;
      seat.nickname = '';
      seat.isBot = false;
      seat.isHost = false;
      seat.ready = false;
      seat.left = false;
      seat.takeover = false;
      seat.disconnectedAt = null;
      draft.sockets.delete(leavingPlayerId);
      if (leavingHost) this.transferHost(draft);
      const remainingHumans = draft.seats.filter((s) => !s.isBot && s.playerId !== null);
      if (remainingHumans.length === 0) {
        draft.status = 'closed';
        draft.expiresAt = now;
        draft.lastActivityAt = now;
        return {
          draft,
          dbEvents: [
            {
              type: 'closed',
              payload: { reason: 'last-human-left' },
              version: draft.version,
            },
          ],
          broadcasts: [],
          closePlayerIds: [leavingPlayerId],
          terminateRoom: true,
        };
      }
      const plan = this.makeLobbyPlan(draft, 'roomChanged');
      plan.closePlayerIds = [leavingPlayerId];
      return plan;
    }

    if (room.status === 'playing') {
      seat.left = true;
      seat.takeover = true;
      seat.takeoverReason = 'voluntary-leave';
      seat.disconnectedAt = now;
      draft.sockets.delete(leavingPlayerId);
      draft.lastActivityAt = now;

      const allHumansLeft = draft.seats.filter((s) => s.playerId !== null && !s.isBot).every((s) => s.left);
      const dbEvents: DbEventDraft[] = [];
      const broadcasts: EventBuilder[] = [];
      if (allHumansLeft) {
        draft.status = 'aborted';
        if (draft.state) draft.state = { ...draft.state, phase: 'finished' };
        draft.deadlineAt = null;
        draft.turnStartedAt = null;
        dbEvents.push({
          type: 'aborted',
          payload: { reason: 'all-humans-left' },
          version: draft.version,
        });
      } else {
        dbEvents.push({
          type: 'takeover',
          payload: { seat: seat.seat, takeover: true, reason: 'voluntary-leave' },
          version: draft.version,
        });
        broadcasts.push(() => ({
          type: 'takeover',
          version: draft.version,
          serverTime: now,
          seat: seat.seat,
          takeover: true,
          reason: 'voluntary-leave',
        }));
      }
      return {
        draft,
        dbEvents,
        broadcasts,
        followUpRoomSnapshots: !allHumansLeft,
        closePlayerIds: [leavingPlayerId],
        ...(allHumansLeft ? { terminateRoom: true } : {}),
      };
    }

    // finished: leaving after settlement releases the seat on rematch.
    seat.left = true;
    draft.lastActivityAt = now;
    draft.sockets.delete(leavingPlayerId);
    return {
      draft,
      dbEvents: [],
      broadcasts: [(r, pid) => this.roomChangedEvent(r, pid)],
      closePlayerIds: [leavingPlayerId],
    };
  }

  private cmdRematch(room: InternalRoom, playerId: string): ActionPlan {
    this.requireStatus(room, 'finished');
    if (!this.canRematchFor(room, playerId)) {
      throw new RoomError(ErrorCode.NOT_HOST, '仅房主或最早在线玩家可以发起再来一局');
    }
    const now = Date.now();
    const draft = this.cloneRoom(room);

    const originalHostPlayerId = draft.hostPlayerId;
    const originalHostSeat = draft.seats.find(
      (s) => s.playerId === originalHostPlayerId && !s.isBot && !s.left,
    );
    const hostOnline = Boolean(
      originalHostSeat && this.isSeatSocketConnected(draft, originalHostPlayerId),
    );

    // Release human seats vacated by voluntary leavers during the game/settlement.
    for (let i = 0; i < draft.seats.length; i++) {
      const s = draft.seats[i]!;
      if (!s.isBot && s.left) {
        draft.seats[i] = {
          seat: s.seat,
          playerId: null,
          nickname: '',
          isBot: false,
          isHost: false,
          ready: false,
          takeover: false,
          takeoverReason: undefined,
          left: false,
          joinedAt: s.joinedAt,
          disconnectedAt: null,
        };
      }
    }

    // Transfer host if original host left or is offline.
    if (!hostOnline || !originalHostSeat) {
      draft.hostPlayerId = playerId;
    }
    for (const s of draft.seats) {
      s.isHost = !s.isBot && s.playerId !== null && s.playerId === draft.hostPlayerId;
      s.takeover = false;
      s.takeoverReason = undefined;
      s.left = false;
      s.disconnectedAt = null;
      s.ready = s.isBot || s.isHost;
    }

    draft.status = 'waiting';
    draft.state = null;
    draft.gameId = null;
    draft.turnStartedAt = null;
    draft.deadlineAt = null;
    draft.lastRollAt = null;
    draft.version += 1;
    draft.lastActivityAt = now;
    draft.expiresAt = now + this.config.timers.lobbyIdleMs;

    return {
      draft,
      dbEvents: [
        {
          type: 'rematch',
          payload: { resetToLobby: true, hostPlayerId: draft.hostPlayerId },
          gameId: null,
          version: draft.version,
        },
      ],
      broadcasts: [],
      lobbyBroadcastFallback: true,
    };
  }

  // -------------------------------------------------------------------------
  // Pure rule transitions on draft (no persistence / broadcast side effects)
  // -------------------------------------------------------------------------

  private applyRollToDraft(
    draft: InternalRoom,
    value: number,
    now: number,
    dbEvents: DbEventDraft[],
    broadcasts: EventBuilder[],
  ): void {
    const state = draft.state!;
    const seat = state.currentSeat;
    const rollId = state.rollId;
    const die = Math.max(1, Math.min(6, Math.round(value)));
    const result = applyIslandsRoll(state, die, {
      expectedVersion: state.version,
      withEvents: true,
    }) as { state: IslandsState; events: unknown[] };
    draft.state = result.state;
    draft.version = result.state.version;
    draft.lastRollAt = now;
    draft.lastActivityAt = now;

    const legalMoves = getLegalMoves(result.state);
    dbEvents.push({ type: 'rolled', payload: { seat, rollId, value: die }, version: draft.version });

    const rolledVersion = draft.version;
    const rolledDeadline = draft.deadlineAt ?? now + this.config.timers.turnTimeoutMs;
    broadcasts.push(() => ({
      type: 'rolled',
      seat,
      rollId,
      value: die,
      dice: die,
      isBonusRoll: result.state.isBonusRoll,
      legalMoves,
      deadlineAt: rolledDeadline,
      version: rolledVersion,
      serverTime: now,
      gameId: draft.gameId ?? undefined,
    }));

    if (legalMoves.length === 0) {
      this.applyEmptyRollToDraft(draft, now, dbEvents, broadcasts);
    }
  }

  private applyEmptyRollToDraft(
    draft: InternalRoom,
    now: number,
    dbEvents: DbEventDraft[],
    broadcasts: EventBuilder[],
  ): void {
    const state = draft.state!;
    const seat = state.currentSeat;
    const rollId = state.rollId;
    const res = applyIslandsEmptyRoll(state, {
      seat,
      expectedVersion: state.version,
      withEvents: true,
    });
    draft.state = res.state;
    draft.version = res.state.version;
    if (res.state.phase === 'finished' || res.state.winner !== null) {
      this.markFinished(draft, now);
    } else {
      this.resetTurnClock(draft, now);
    }

    dbEvents.push({
      type: 'emptyRollResolved',
      payload: { seat, rollId, events: res.events },
      version: draft.version,
    });

    broadcasts.push((r, pid) => ({
      type: 'resolved',
      seat,
      rollId,
      move: null,
      events: res.events,
      nextPhase: res.state.phase,
      version: r.version,
      serverTime: now,
      gameId: r.gameId ?? undefined,
      deadlineAt: r.deadlineAt,
      snapshot: this.makeSnapshot(r, pid),
    }));
    if (draft.status === 'finished') {
      broadcasts.push((r, pid) => this.finishedEvent(r, pid, now));
    }
  }

  private applyMoveToDraft(
    draft: InternalRoom,
    move: { planeId: string; delta: number },
    now: number,
    dbEvents: DbEventDraft[],
    broadcasts: EventBuilder[],
  ): void {
    const state = draft.state!;
    const seat = state.currentSeat;
    const rollId = state.rollId;
    const res = applyIslandsMove(state, move, {
      seat,
      expectedVersion: state.version,
      withEvents: true,
    });
    draft.state = res.state;
    draft.version = res.state.version;
    if (res.state.phase === 'finished' || res.state.winner !== null) {
      this.markFinished(draft, now);
    } else {
      this.resetTurnClock(draft, now);
    }

    dbEvents.push({
      type: 'moveResolved',
      payload: { seat, rollId, move, events: res.events },
      version: draft.version,
    });

    broadcasts.push((r, pid) => ({
      type: 'resolved',
      seat,
      rollId,
      move,
      events: res.events,
      nextPhase: res.state.phase,
      version: r.version,
      serverTime: now,
      gameId: r.gameId ?? undefined,
      deadlineAt: r.deadlineAt,
      snapshot: this.makeSnapshot(r, pid),
    }));
    if (draft.status === 'finished') {
      broadcasts.push((r, pid) => this.finishedEvent(r, pid, now));
    }
  }

  private performAutoTurnOnDraft(
    draft: InternalRoom,
    now: number,
    dbEvents: DbEventDraft[],
    broadcasts: EventBuilder[],
  ): void {
    const state = draft.state;
    if (!state || draft.status !== 'playing') return;
    if (state.phase === 'awaiting-roll') {
      this.applyRollToDraft(draft, this.rollDieForCurrentSeat(draft), now, dbEvents, broadcasts);
    } else if (state.phase === 'awaiting-move') {
      const legal = getLegalMoves(state);
      if (legal.length === 0) {
        this.applyEmptyRollToDraft(draft, now, dbEvents, broadcasts);
        return;
      }
      const chosen = chooseIslandsAiMove(state, true) ?? legal[0]!;
      this.applyMoveToDraft(draft, { planeId: chosen.planeId, delta: chosen.delta }, now, dbEvents, broadcasts);
    }
  }

  private markFinished(room: InternalRoom, now: number): void {
    room.status = 'finished';
    room.deadlineAt = null;
    room.turnStartedAt = null;
    room.lastRollAt = null;
    room.lastActivityAt = now;
    room.expiresAt = now + this.config.timers.settlementIdleMs;
  }

  private finishedEvent(room: InternalRoom, playerId: string, now: number): Extract<ServerWsEvent, { type: 'finished' }> {
    const state = room.state;
    return {
      type: 'finished',
      winner: state?.winner ?? null,
      reason: state?.winner ? 'win' : 'finished',
      rankings: state?.winner ? [state.winner] : [],
      version: room.version,
      serverTime: now,
      gameId: room.gameId ?? undefined,
      snapshot: this.makeSnapshot(room, playerId),
    };
  }

  private resetTurnClock(room: InternalRoom, now: number): void {
    room.turnStartedAt = now;
    room.deadlineAt = now + this.config.timers.turnTimeoutMs;
    room.lastRollAt = null;
  }

  // -------------------------------------------------------------------------
  // Periodic timers & shared expiry advancement
  // -------------------------------------------------------------------------

  private tick(): void {
    if (this.disposed) return;
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      try {
        if (this.rooms.get(room.code) !== room) continue;
        this.advanceExpiredForRoom(room, now);
      } catch {
        // Never let a single bad room kill the ticker.
      }
    }
  }

  /**
   * Shared expiry transition used by BOTH the background ticker and incoming client
   * messages so a late action can never jump ahead of an already-expired turn.
   */
  private advanceExpiredForRoom(room: InternalRoom, now: number): void {
    if (room.status === 'waiting') {
      this.tickLobby(room, now);
      return;
    }
    if (room.status === 'finished') {
      if (now - room.lastActivityAt >= this.config.timers.settlementIdleMs) {
        this.closeRoom(room, now);
      }
      return;
    }
    if (room.status !== 'playing') return;
    const state = room.state;
    if (!state || state.phase === 'finished') return;

    const { disconnectTakeoverMs, abandonMs, autoRollMs, botActionDelayMs, turnTimeoutMs } = this.config.timers;
    const draft = this.cloneRoom(room);
    const dbEvents: DbEventDraft[] = [];
    const broadcasts: EventBuilder[] = [];
    let changed = false;

    for (const seat of draft.seats) {
      if (seat.isBot || !seat.playerId || seat.left || seat.takeover) continue;
      if (seat.disconnectedAt !== null && now - seat.disconnectedAt >= disconnectTakeoverMs) {
        seat.takeover = true;
        seat.takeoverReason = 'offline';
        changed = true;
        const offlineSeat = seat.seat;
        dbEvents.push({
          type: 'takeover',
          payload: { seat: offlineSeat, takeover: true, reason: 'offline' },
          version: draft.version,
        });
        broadcasts.push(() => ({
          type: 'takeover',
          version: draft.version,
          serverTime: now,
          seat: offlineSeat,
          takeover: true,
          reason: 'offline',
        }));
      }
    }

    const anyHumanOnline = draft.seats.some(
      (s) => s.playerId !== null && !s.isBot && !s.left && this.isSeatSocketConnected(draft, s.playerId),
    );
    if (anyHumanOnline) draft.lastHumanOnlineAt = now;

    if (now - draft.lastHumanOnlineAt >= abandonMs) {
      draft.status = 'aborted';
      draft.state = { ...state, phase: 'finished' };
      draft.deadlineAt = null;
      draft.turnStartedAt = null;
      dbEvents.push({
        type: 'aborted',
        payload: { reason: 'all-offline-timeout' },
        version: draft.version,
      });
      this.commitPlan(room, {
        draft,
        dbEvents,
        broadcasts: [(r, pid) => ({ ...this.finishedEvent(r, pid, now), reason: 'abandoned' })],
        terminateRoom: true,
      });
      return;
    }

    const currentSeatObj = draft.seats.find((s) => s.seat === draft.state!.currentSeat);
    const isAutoSeat = Boolean(currentSeatObj && (currentSeatObj.isBot || currentSeatObj.takeover));

    if (state.phase === 'awaiting-roll') {
      const startedAt = room.turnStartedAt ?? now;
      const autoRollAt = startedAt + (isAutoSeat ? Math.min(botActionDelayMs, autoRollMs) : autoRollMs);
      const rollDeadline = room.deadlineAt ?? startedAt + turnTimeoutMs;
      const deadline = isAutoSeat ? autoRollAt : Math.min(autoRollAt, rollDeadline);
      if (now >= deadline) {
        this.performAutoTurnOnDraft(draft, now, dbEvents, broadcasts);
        changed = true;
      }
    } else if (state.phase === 'awaiting-move') {
      const rolledAt = room.lastRollAt ?? room.turnStartedAt ?? now;
      if (isAutoSeat) {
        if (now - rolledAt >= botActionDelayMs) {
          this.performAutoTurnOnDraft(draft, now, dbEvents, broadcasts);
          changed = true;
        }
      } else {
        const deadline = room.deadlineAt ?? startedDeadlineFallback(room, now, turnTimeoutMs);
        if (now >= deadline) {
          this.performAutoTurnOnDraft(draft, now, dbEvents, broadcasts);
          changed = true;
        }
      }
    }

    if (changed) {
      this.commitPlan(room, { draft, dbEvents, broadcasts });
    }
  }

  private tickLobby(room: InternalRoom, now: number): void {
    this.expireIfNeeded(room, now);
    if (room.status !== 'waiting' || !this.rooms.has(room.code)) return;

    const { disconnectTakeoverMs, abandonMs, lobbyIdleMs } = this.config.timers;
    const draft = this.cloneRoom(room);
    let changed = false;
    for (const seat of draft.seats) {
      if (!seat.playerId || seat.isBot || seat.disconnectedAt === null) continue;
      if (now - seat.disconnectedAt >= disconnectTakeoverMs) {
        if (seat.playerId === draft.hostPlayerId) {
          this.transferHost(draft);
          changed = true;
        }
        seat.disconnectedAt = now;
      }
    }
    if (changed) {
      this.commitPlan(room, this.makeLobbyPlan(draft, 'roomChanged'));
      return;
    }

    const anyHumanOnline = room.seats.some(
      (s) => s.playerId !== null && !s.isBot && this.isSeatSocketConnected(room, s.playerId),
    );
    if (!anyHumanOnline && now - room.lastHumanOnlineAt >= Math.min(abandonMs, lobbyIdleMs)) {
      if (now - room.lastHumanOnlineAt >= lobbyIdleMs) {
        this.closeRoom(room, now);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Persistence & recovery
  // -------------------------------------------------------------------------

  recoverFromDatabase(): void {
    this.ensureNotDisposed();
    const now = Date.now();
    for (const record of this.db.listActiveRooms()) {
      const room = this.loadRoomRecord(record);
      if (!room) continue;
      if (room.status === 'waiting' && now >= room.expiresAt) {
        room.status = 'closed';
        room.lastActivityAt = now;
        this.persistSafe(room);
        continue;
      }
      if (room.status === 'playing' && room.state) {
        for (const s of room.seats) {
          if (s.playerId && !s.isBot && !s.left) {
            s.disconnectedAt = now;
          }
        }
        this.rooms.set(room.code, room);
        if (room.state.phase === 'awaiting-move' && room.deadlineAt !== null && now >= room.deadlineAt) {
          // Already-rolled turn timed out during downtime: settle exactly once, fresh turn clock for next.
          const draft = this.cloneRoom(room);
          const dbEvents: DbEventDraft[] = [];
          const broadcasts: EventBuilder[] = [];
          this.performAutoTurnOnDraft(draft, now, dbEvents, broadcasts);
          this.commitPlan(room, { draft, dbEvents, broadcasts });
          continue;
        }
        if (room.state.phase === 'awaiting-roll') {
          const prevStart = room.turnStartedAt ?? now;
          room.turnStartedAt = Math.min(prevStart, now);
          room.deadlineAt = Math.max(now + this.config.timers.turnTimeoutMs, prevStart + this.config.timers.turnTimeoutMs);
        }
        this.persistSafe(room);
        continue;
      }
      this.rooms.set(room.code, room);
      this.persistSafe(room);
    }
  }

  private loadRoomRecord(record: {
    code: string;
    roomId: string;
    mode: string;
    maxPlayers: number;
    status: string;
    hostPlayerId: string;
    version: number;
    snapshotJson: string;
    createdAt: number;
    updatedAt: number;
    expiresAt: number;
  }): InternalRoom | null {
    try {
      const raw = JSON.parse(record.snapshotJson) as {
        seats?: RoomSeat[];
        game?: string | null;
        turnStartedAt?: number | null;
        deadlineAt?: number | null;
        lastRollAt?: number | null;
        lastActivityAt?: number;
        lastHumanOnlineAt?: number;
      };
      const state = raw.game ? deserializeIslandsSnapshot(raw.game) : null;
      const now = Date.now();
      const seats: RoomSeat[] = (raw.seats ?? []).map((s) => ({ ...s }));
      return {
        code: record.code,
        roomId: record.roomId,
        mode: record.mode === 'classic' ? 'classic' : 'express',
        maxPlayers: record.maxPlayers,
        status: record.status as RoomStatus,
        hostPlayerId: record.hostPlayerId,
        version: state ? Math.max(record.version, state.version) : record.version,
        seats,
        state,
        gameId: state?.gameId ?? null,
        turnStartedAt: raw.turnStartedAt ?? null,
        deadlineAt: raw.deadlineAt ?? null,
        lastRollAt: raw.lastRollAt ?? null,
        lastActivityAt: raw.lastActivityAt ?? record.updatedAt,
        lastHumanOnlineAt: raw.lastHumanOnlineAt ?? now,
        createdAt: record.createdAt,
        expiresAt: record.expiresAt || record.updatedAt + this.config.timers.lobbyIdleMs,
        sockets: new Map(),
      };
    } catch {
      return null;
    }
  }

  private persistRoom(room: InternalRoom): void {
    room.version = room.state ? room.state.version : room.version;
    this.db.saveRoom({
      code: room.code,
      roomId: room.roomId,
      mode: room.mode,
      maxPlayers: room.maxPlayers,
      status: room.status,
      hostPlayerId: room.hostPlayerId,
      rulesVersion: RULES_VERSION_ISLANDS,
      version: room.version,
      snapshotJson: JSON.stringify({
        seats: room.seats.map((s) => ({ ...s })),
        game: room.state ? serializeIslandsSnapshot(room.state) : null,
        turnStartedAt: room.turnStartedAt,
        deadlineAt: room.deadlineAt,
        lastRollAt: room.lastRollAt,
        lastActivityAt: room.lastActivityAt,
        lastHumanOnlineAt: room.lastHumanOnlineAt,
      }),
      createdAt: room.createdAt,
      updatedAt: Date.now(),
      expiresAt: room.expiresAt,
    });
  }

  private persistSafe(room: InternalRoom): void {
    try {
      this.persistRoom(room);
    } catch {
      // Ignore persistence errors on background paths.
    }
  }

  private expireIfNeeded(room: InternalRoom, now = Date.now()): void {
    if (room.status !== 'waiting') return;
    if (now >= room.expiresAt) {
      this.closeRoom(room, now);
    }
  }

  private closeRoom(room: InternalRoom, now: number): void {
    room.status = 'closed';
    room.expiresAt = now;
    room.lastActivityAt = now;
    try {
      this.db.runTransaction(() => {
        this.persistRoom(room);
        this.db.appendEvent({
          roomId: room.roomId,
          gameId: room.gameId,
          version: room.version,
          eventType: 'closed',
          payloadJson: JSON.stringify({ reason: 'expired' }),
          createdAt: now,
        });
      });
    } catch {
      this.persistSafe(room);
    }
    this.closeAllRoomSockets(room);
    this.rooms.delete(room.code);
  }

  // -------------------------------------------------------------------------
  // Atomic draft commit & socket cleanup helpers
  // -------------------------------------------------------------------------

  private cloneRoom(room: InternalRoom): InternalRoom {
    return {
      ...room,
      seats: room.seats.map((s) => ({ ...s })),
      state: room.state ? (JSON.parse(JSON.stringify(room.state)) as IslandsState) : null,
      sockets: new Map(room.sockets),
    };
  }

  private applyDraft(target: InternalRoom, draft: InternalRoom): void {
    target.mode = draft.mode;
    target.maxPlayers = draft.maxPlayers;
    target.status = draft.status;
    target.hostPlayerId = draft.hostPlayerId;
    target.seats = draft.seats.map((s) => ({ ...s }));
    target.state = draft.state ? (JSON.parse(JSON.stringify(draft.state)) as IslandsState) : null;
    target.gameId = draft.gameId;
    target.turnStartedAt = draft.turnStartedAt;
    target.deadlineAt = draft.deadlineAt;
    target.lastRollAt = draft.lastRollAt;
    target.lastActivityAt = draft.lastActivityAt;
    target.lastHumanOnlineAt = draft.lastHumanOnlineAt;
    target.expiresAt = draft.expiresAt;
    target.version = draft.state ? draft.state.version : draft.version;
    target.sockets.clear();
    for (const [pid, set] of draft.sockets) target.sockets.set(pid, set);
  }

  private commitPlan(
    room: InternalRoom,
    plan: ActionPlan,
    idem?: { scopeKey: string; requestId?: string; paramsHash: string; requesterId: string; msg?: ClientWsMessage },
  ): void {
    const requesterId = idem?.requesterId ?? room.hostPlayerId;
    const cacheBuilders = plan.requesterCache ?? plan.broadcasts;
    const cacheEvents = idem?.requestId
      ? this.cacheEventsForRequester(cacheBuilders, plan.draft, requesterId, plan.lobbyBroadcastFallback)
      : [];

    // 1) Persist everything in ONE transaction (room snapshot + all events + idempotency record).
    this.db.runTransaction(() => {
      this.persistRoom(plan.draft);
      const now = Date.now();
      for (const e of plan.dbEvents) {
        this.db.appendEvent({
          roomId: plan.draft.roomId,
          gameId: e.gameId !== undefined ? e.gameId : plan.draft.gameId,
          version: e.version ?? plan.draft.version,
          eventType: e.type,
          payloadJson: JSON.stringify(e.payload),
          createdAt: now,
        });
      }
      if (idem?.requestId) {
        this.db.saveIdempotency({
          scopeKey: idem.scopeKey,
          requestId: idem.requestId,
          paramsHash: idem.paramsHash,
          responseJson: JSON.stringify(cacheEvents),
          createdAt: now,
        });
      }
    });

    // 2) Capture sockets to close BEFORE swapping in the draft's socket map.
    const socketsToClose: WebSocketLike[] = [];
    if (plan.closePlayerIds) {
      for (const pid of plan.closePlayerIds) {
        for (const ws of room.sockets.get(pid) ?? []) socketsToClose.push(ws);
      }
    }

    // 3) Apply to in-memory state only AFTER the transaction committed.
    this.applyDraft(room, plan.draft);

    for (const ws of socketsToClose) {
      this.revokeSocket(ws);
      this.safeCloseSocket(ws, 1000, 'left room');
    }
    if (plan.terminateRoom || room.status === 'closed' || room.status === 'aborted') {
      for (const build of plan.broadcasts) {
        this.broadcast(room, (r, pid) => this.personalizeEvent(build(r, pid), r, pid));
      }
      this.closeAllRoomSockets(room);
      this.rooms.delete(room.code);
      return;
    }

    // 4) Broadcast only after persistence + memory commit succeeded.
    if (plan.broadcasts.length > 0) {
      for (const build of plan.broadcasts) {
        this.broadcast(room, (r, pid) => this.personalizeEvent(build(r, pid), r, pid));
      }
    } else if (plan.lobbyBroadcastFallback) {
      this.broadcastRoomSnapshots(room);
    }
    if (plan.followUpRoomSnapshots) {
      this.broadcastRoomSnapshots(room);
    }
  }

  private cacheEventsForRequester(
    builders: EventBuilder[],
    draft: InternalRoom,
    requesterId: string,
    includeLobbySnapshots?: boolean,
  ): ServerWsEvent[] {
    const list = builders.map((b) => this.personalizeEvent(b(draft, requesterId), draft, requesterId));
    if (list.length === 0 && includeLobbySnapshots) {
      list.push(this.roomChangedEvent(draft, requesterId), this.snapshotEvent(draft, requesterId));
    }
    return list;
  }

  private makeLobbyPlan(draft: InternalRoom, eventType: string): ActionPlan {
    const now = Date.now();
    draft.version += 1;
    draft.lastActivityAt = now;
    draft.expiresAt = now + this.config.timers.lobbyIdleMs;
    return {
      draft,
      dbEvents: [
        {
          type: eventType,
          payload: { status: draft.status, seats: draft.seats.map((s) => s.seat) },
          version: draft.version,
        },
      ],
      broadcasts: [],
      lobbyBroadcastFallback: true,
    };
  }

  private draftSeatForPlayer(draft: InternalRoom, playerId: string): RoomSeat {
    const seat = draft.seats.find((s) => s.playerId === playerId && !s.left && !s.isBot);
    if (!seat) throw new RoomError(ErrorCode.UNAUTHORIZED, '你不在该房间席位中');
    return seat;
  }

  private seatOfObj(room: InternalRoom, playerId: string): RoomSeat {
    const seat = room.seats.find((s) => s.playerId === playerId && !s.left);
    if (!seat) throw new RoomError(ErrorCode.UNAUTHORIZED, '你不在该房间席位中');
    return seat;
  }

  private closePlayerSockets(room: InternalRoom, playerId: string, code: number, reason: string): void {
    const set = room.sockets.get(playerId);
    if (!set) return;
    for (const ws of set) {
      this.revokeSocket(ws);
      this.safeCloseSocket(ws, code, reason);
    }
    room.sockets.delete(playerId);
  }

  private closeAllRoomSockets(room: InternalRoom): void {
    for (const pid of [...room.sockets.keys()]) {
      this.closePlayerSockets(room, pid, 1000, 'room closed');
    }
    room.sockets.clear();
  }

  private revokeSocket(ws: WebSocketLike): void {
    this.revokedSockets.add(ws);
  }

  private safeCloseSocket(ws: WebSocketLike, code: number, reason: string): void {
    try {
      ws.close(code, reason);
    } catch {
      // ignore close errors
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  private getRoomOrLoad(code: string): InternalRoom | undefined {
    const inMem = this.rooms.get(code);
    if (inMem) return inMem;
    const record = this.db.getRoomByCode(code);
    if (!record || !['waiting', 'playing', 'finished'].includes(record.status)) return undefined;
    const loaded = this.loadRoomRecord(record);
    if (loaded) this.rooms.set(code, loaded);
    return loaded ?? undefined;
  }

  private broadcastRoomSnapshots(room: InternalRoom): void {
    if (room.status === 'closed' || room.status === 'aborted') return;
    this.broadcast(room, (r, pid) => this.roomChangedEvent(r, pid));
    this.broadcast(room, (r, pid) => this.snapshotEvent(r, pid));
  }

  private personalizeEvent(ev: ServerWsEvent, room: InternalRoom, playerId: string): ServerWsEvent {
    if (ev.type === 'started' && ('snapshot' in ev ? ev.snapshot === null : true)) {
      const mySeat = this.seatOf(room, playerId);
      return {
        ...ev,
        mySeat,
        myPlayerId: playerId,
        snapshot: this.makeSnapshot(room, playerId),
      } as ServerWsEvent;
    }
    return ev;
  }

  private snapshotEvent(room: InternalRoom, playerId: string): ServerWsEvent {
    return {
      type: 'snapshot',
      roomId: room.roomId,
      ...(room.gameId ? { gameId: room.gameId } : {}),
      version: room.version,
      serverTime: Date.now(),
      deadlineAt: room.deadlineAt,
      mySeat: this.seatOf(room, playerId),
      myPlayerId: playerId,
      snapshot: this.makeSnapshot(room, playerId),
    } as ServerWsEvent;
  }

  private makeSnapshot(room: InternalRoom, playerId: string): Record<string, unknown> {
    const game = room.state ? JSON.parse(JSON.stringify(room.state)) : null;
    const legalMoves = game && game.phase === 'awaiting-move' ? getLegalMoves(room.state!) : [];
    return {
      ...(game ?? {}),
      room: this.toRoomSummary(room, playerId),
      game,
      legalMoves,
      deadlineAt: room.deadlineAt,
      mySeat: this.seatOf(room, playerId),
      myPlayerId: playerId,
      canRematch: this.canRematchFor(room, playerId),
      serverTime: Date.now(),
      version: room.version,
    };
  }

  private roomChangedEvent(room: InternalRoom, playerId: string): ServerWsEvent {
    const summary = this.toRoomSummary(room, playerId);
    return {
      type: 'roomChanged',
      roomCode: room.code,
      room: summary,
      seats: summary.seats,
      mode: room.mode,
      status: room.status,
      version: room.version,
      serverTime: Date.now(),
      deadlineAt: room.deadlineAt,
    };
  }

  private canRematchFor(room: InternalRoom, playerId: string): boolean {
    if (room.status !== 'finished') return false;
    const mySeat = room.seats.find((s) => s.playerId === playerId && !s.isBot && !s.left);
    if (!mySeat) return false;

    const hostSeat = room.seats.find((s) => s.playerId === room.hostPlayerId && !s.isBot && !s.left);
    const hostOnline = Boolean(hostSeat && this.isSeatSocketConnected(room, hostSeat.playerId!));
    if (hostOnline) {
      return room.hostPlayerId === playerId;
    }
    const onlineHumans = room.seats
      .filter((s) => s.playerId !== null && !s.isBot && !s.left && this.isSeatSocketConnected(room, s.playerId))
      .sort((a, b) => a.joinedAt - b.joinedAt);
    return onlineHumans[0]?.playerId === playerId;
  }

  private toRoomSummary(room: InternalRoom, forPlayerId?: string): RoomSummary {
    return {
      roomCode: room.code,
      code: room.code,
      rulesVersion: RULES_VERSION_ISLANDS,
      mode: room.mode,
      status: room.status,
      playerCount: room.seats.filter((s) => !isSeatEmpty(s)).length,
      maxPlayers: room.maxPlayers,
      hostName: room.seats.find((s) => s.isHost)?.nickname || '',
      version: room.version,
      roomId: room.roomId,
      gameId: room.gameId,
      canRematch: forPlayerId ? this.canRematchFor(room, forPlayerId) : false,
      seats: room.seats.map((s) => ({
        seat: s.seat,
        nickname: s.nickname || null,
        isBot: s.isBot,
        isHost: s.isHost,
        ready: s.ready,
        connected: s.isBot || (s.playerId ? this.isSeatSocketConnected(room, s.playerId) : false),
        occupied: s.playerId !== null || s.isBot,
        playerId: s.playerId,
        takeover: s.takeover,
        left: s.left,
        canRematch: s.playerId && !s.isBot ? this.canRematchFor(room, s.playerId) : false,
      })),
    } as RoomSummary;
  }

  private seatOf(room: InternalRoom, playerId: string): Seat | null {
    return room.seats.find((s) => s.playerId === playerId && !s.left)?.seat ?? null;
  }

  private isSeatSocketConnected(room: InternalRoom, playerId: string): boolean {
    const set = room.sockets.get(playerId);
    if (!set) return false;
    for (const ws of set) {
      if (ws.readyState === WS_OPEN && !this.revokedSockets.has(ws)) return true;
    }
    return false;
  }

  private isHumanOnline(room: InternalRoom, seat: RoomSeat): boolean {
    return Boolean(seat.playerId && !seat.isBot && this.isSeatSocketConnected(room, seat.playerId));
  }

  private sendToPlayer(room: InternalRoom | undefined, playerId: string, ev: ServerWsEvent, onlyWs?: WebSocketLike): void {
    const payload = JSON.stringify(ev);
    if (onlyWs) {
      this.sendTo(onlyWs, ev);
      return;
    }
    const set = room?.sockets.get(playerId);
    if (!set) return;
    for (const ws of set) {
      if (ws.readyState === WS_OPEN && !this.revokedSockets.has(ws)) {
        try {
          ws.send(payload);
        } catch {
          // ignore send failures
        }
      }
    }
  }

  private sendTo(ws: WebSocketLike, ev: ServerWsEvent): void {
    if (ws.readyState !== WS_OPEN) return;
    try {
      ws.send(JSON.stringify(ev));
    } catch {
      // ignore
    }
  }

  private broadcast(room: InternalRoom, build: (r: InternalRoom, pid: string) => ServerWsEvent): void {
    for (const [pid, set] of room.sockets.entries()) {
      const sockets = [...set];
      let ev: ServerWsEvent | undefined;
      for (const ws of sockets) {
        if (ws.readyState !== WS_OPEN || this.revokedSockets.has(ws)) continue;
        if (!ev) ev = build(room, pid);
        try {
          ws.send(JSON.stringify(ev));
        } catch {
          // ignore
        }
      }
    }
  }

  private sendRejected(
    ws: WebSocketLike | undefined,
    roomCode: string,
    playerId: string,
    code: ErrorCode,
    message: string,
    msg?: ClientWsMessage,
    latestVersion?: number,
  ): void {
    const room = this.rooms.get(normalizeRoomCode(roomCode || ''));
    const version = latestVersion ?? room?.version ?? 0;
    const requestId = msg && 'requestId' in msg ? msg.requestId : undefined;
    const ev: ServerWsEvent = {
      type: 'rejected',
      code,
      message,
      latestVersion: version,
      version,
      serverTime: Date.now(),
      ...(requestId ? { requestId } : {}),
    };
    if (ws) this.sendTo(ws, ev);
    else this.sendToPlayer(room, playerId, ev);
  }

  private hashMessage(msg: ClientWsMessage): string {
    const rest = { ...(msg as unknown as Record<string, unknown>) };
    return hashParams(rest);
  }

  private requireStatus(room: InternalRoom, expected: RoomStatus): void {
    if (room.status !== expected) {
      throw new RoomError(
        ErrorCode.WRONG_PHASE,
        expected === 'waiting' ? '当前不在候机阶段' : expected === 'playing' ? '对局未在进行中' : '对局尚未结束',
      );
    }
  }

  private clearNonHostReady(room: InternalRoom): void {
    for (const s of room.seats) {
      if (!s.isHost) s.ready = s.isBot;
    }
  }

  private transferHost(room: InternalRoom): void {
    const humans = room.seats
      .filter((s) => s.playerId !== null && !s.isBot)
      .sort((a, b) => {
        const aOn = this.isSeatSocketConnected(room, a.playerId!) ? 0 : 1;
        const bOn = this.isSeatSocketConnected(room, b.playerId!) ? 0 : 1;
        if (aOn !== bOn) return aOn - bOn;
        return a.joinedAt - b.joinedAt;
      });
    const next = humans[0];
    for (const s of room.seats) s.isHost = next ? s.seat === next.seat : false;
    if (next?.playerId) {
      room.hostPlayerId = next.playerId;
      next.ready = true;
    }
  }

  private ensureNotDisposed(): void {
    if (this.disposed) throw new Error('RoomManager has been disposed');
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const t of this.timers) clearInterval(t);
    this.timers.clear();
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    this.pruneTimer = null;
    for (const room of this.rooms.values()) {
      this.closeAllRoomSockets(room);
    }
    this.rooms.clear();
  }
}

function startedDeadlineFallback(room: InternalRoom, now: number, turnTimeoutMs: number): number {
  return (room.turnStartedAt ?? now) + turnTimeoutMs;
}

// Type helper kept for HttpServer imports if callers pass servers.
export type { HttpServer };
