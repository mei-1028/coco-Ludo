import { ErrorCode, MAX_WS_MESSAGE_BYTES, ROOM_CODE_REGEX } from './constants.js';
import type { GameMode, RulesVersion } from './constants.js';
import type { RoomStatus, SeatLetter } from './http.js';
import { isValidRoomCode, utf8ByteLength } from './validation.js';

export type { SeatLetter };

export interface WsEnvelopeMeta {
  requestId?: string;
  gameId?: string;
  expectedVersion?: number;
}

export interface ReadyWsMessage extends WsEnvelopeMeta {
  type: 'ready';
  ready: boolean;
}

export interface AddBotWsMessage extends WsEnvelopeMeta {
  type: 'addBot';
  seat?: SeatLetter;
}

export interface RemoveBotWsMessage extends WsEnvelopeMeta {
  type: 'removeBot';
  seat?: SeatLetter;
}

export interface StartWsMessage extends WsEnvelopeMeta {
  type: 'start';
  roomId?: string;
}

export interface RollWsMessage extends WsEnvelopeMeta {
  type: 'roll';
  gameId: string;
  rollId: number;
  expectedVersion: number;
  requestId: string;
}

export interface MoveWsMessage extends WsEnvelopeMeta {
  type: 'move';
  gameId: string;
  rollId: number;
  expectedVersion: number;
  requestId: string;
  planeId: string;
  delta: number;
}

export interface LeaveWsMessage extends WsEnvelopeMeta {
  type: 'leave';
  confirm?: boolean;
}

export interface RematchWsMessage extends WsEnvelopeMeta {
  type: 'rematch';
  roomId?: string;
}

export interface ResumeWsMessage {
  type: 'resume';
  roomCode: string;
  lastVersion?: number;
  lastConfirmedVersion?: number;
}

export interface PingWsMessage {
  type: 'ping';
  clientTime?: number;
}

export type ClientWsMessage =
  | ReadyWsMessage
  | AddBotWsMessage
  | RemoveBotWsMessage
  | StartWsMessage
  | RollWsMessage
  | MoveWsMessage
  | LeaveWsMessage
  | RematchWsMessage
  | ResumeWsMessage
  | PingWsMessage;

export type ClientWsMessageType = ClientWsMessage['type'];

export interface ProtocolParseError {
  code: ErrorCode;
  message: string;
}

export class ProtocolValidationError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'ProtocolValidationError';
    this.code = code;
  }
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; error: ProtocolParseError };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isNonEmptyString(v: unknown, maxLen = 128): v is string {
  return typeof v === 'string' && v.length > 0 && v.length <= maxLen;
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function isSeatLetter(v: unknown): v is SeatLetter {
  return v === 'A' || v === 'B' || v === 'C' || v === 'D';
}

function hasValidOptionalMeta(obj: Record<string, unknown>): boolean {
  if (obj.requestId !== undefined && !isNonEmptyString(obj.requestId, 64)) return false;
  if (obj.expectedVersion !== undefined && !isIntInRange(obj.expectedVersion, 0, Number.MAX_SAFE_INTEGER)) return false;
  if (obj.gameId !== undefined && !isNonEmptyString(obj.gameId, 64)) return false;
  return true;
}

function validateClientObject(obj: Record<string, unknown>): ClientWsMessage {
  if (typeof obj.type !== 'string') {
    throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, '缺少 type 字段');
  }
  if (!hasValidOptionalMeta(obj)) {
    throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, '消息元字段格式错误');
  }

  switch (obj.type) {
    case 'ready': {
      if (typeof obj.ready !== 'boolean') {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'ready 必须为布尔值');
      }
      return {
        type: 'ready',
        ready: obj.ready,
        ...(obj.requestId !== undefined ? { requestId: obj.requestId as string } : {}),
      };
    }
    case 'addBot':
    case 'removeBot': {
      if (obj.seat !== undefined && !isSeatLetter(obj.seat)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'seat 必须为 A/B/C/D');
      }
      const base: AddBotWsMessage | RemoveBotWsMessage = {
        type: obj.type,
        ...(obj.seat !== undefined ? { seat: obj.seat as SeatLetter } : {}),
        ...(obj.requestId !== undefined ? { requestId: obj.requestId as string } : {}),
      };
      return base;
    }
    case 'start':
    case 'rematch': {
      const out: StartWsMessage | RematchWsMessage = { type: obj.type };
      if (obj.requestId !== undefined) out.requestId = obj.requestId as string;
      if (obj.roomId !== undefined) {
        if (!isNonEmptyString(obj.roomId, 64)) {
          throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'roomId 格式错误');
        }
        out.roomId = obj.roomId;
      }
      return out;
    }
    case 'roll': {
      if (!isNonEmptyString(obj.gameId, 64) || !isIntInRange(obj.rollId, 1, 1_000_000_000)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'roll 参数非法');
      }
      if (!isIntInRange(obj.expectedVersion, 0, Number.MAX_SAFE_INTEGER)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'expectedVersion 非法');
      }
      if (!isNonEmptyString(obj.requestId, 64)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'requestId 非法');
      }
      return {
        type: 'roll',
        gameId: obj.gameId,
        rollId: obj.rollId,
        expectedVersion: obj.expectedVersion,
        requestId: obj.requestId,
      };
    }
    case 'move': {
      if (!isNonEmptyString(obj.gameId, 64) || !isIntInRange(obj.rollId, 1, 1_000_000_000)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'move gameId/rollId 非法');
      }
      if (!isIntInRange(obj.expectedVersion, 0, Number.MAX_SAFE_INTEGER)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'expectedVersion 非法');
      }
      if (!isNonEmptyString(obj.requestId, 64)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'requestId 非法');
      }
      if (!isNonEmptyString(obj.planeId, 16) || !/^[A-D]-[1-4]$/.test(obj.planeId)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'planeId 非法');
      }
      if (obj.delta !== -1 && obj.delta !== 0 && obj.delta !== 1) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'delta 只能为 -1、0 或 1');
      }
      return {
        type: 'move',
        gameId: obj.gameId,
        rollId: obj.rollId,
        expectedVersion: obj.expectedVersion,
        requestId: obj.requestId,
        planeId: obj.planeId,
        delta: obj.delta,
      };
    }
    case 'leave': {
      const out: LeaveWsMessage = { type: 'leave' };
      if (obj.confirm !== undefined) {
        if (typeof obj.confirm !== 'boolean') {
          throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'confirm 必须为布尔值');
        }
        out.confirm = obj.confirm;
      }
      if (obj.requestId !== undefined) out.requestId = obj.requestId as string;
      return out;
    }
    case 'resume': {
      const code = typeof obj.roomCode === 'string' ? obj.roomCode.trim().toUpperCase() : '';
      if (!ROOM_CODE_REGEX.test(code) || !isValidRoomCode(code)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'resume roomCode 非法');
      }
      const lastVersion = obj.lastConfirmedVersion ?? obj.lastVersion;
      if (lastVersion !== undefined && !isIntInRange(lastVersion, 0, Number.MAX_SAFE_INTEGER)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'lastVersion 非法');
      }
      return {
        type: 'resume',
        roomCode: code,
        ...(lastVersion !== undefined ? { lastVersion, lastConfirmedVersion: lastVersion } : {}),
      };
    }
    case 'ping': {
      if (obj.clientTime !== undefined && (typeof obj.clientTime !== 'number' || !Number.isFinite(obj.clientTime) || obj.clientTime < 0)) {
        throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'clientTime 非法');
      }
      return {
        type: 'ping',
        ...(obj.clientTime !== undefined ? { clientTime: obj.clientTime as number } : {}),
      };
    }
    default:
      throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, `未知消息类型: ${obj.type}`);
  }
}

/** Parse and strictly validate a client WebSocket message (throws ProtocolValidationError). */
export function parseClientWsMessage(raw: string): ClientWsMessage {
  if (typeof raw !== 'string') {
    throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, '消息必须为字符串');
  }
  if (utf8ByteLength(raw) > MAX_WS_MESSAGE_BYTES) {
    throw new ProtocolValidationError(ErrorCode.PAYLOAD_TOO_LARGE, '消息超过 8 KiB 上限');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, 'JSON 解析失败');
  }
  if (!isPlainObject(parsed)) {
    throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, '消息必须是 JSON 对象');
  }
  return validateClientObject(parsed);
}

/** Non-throwing variant returning structured result. */
export function tryParseClientWsMessage(raw: string): ParseResult<ClientWsMessage> {
  try {
    return { ok: true, value: parseClientWsMessage(raw) };
  } catch (err) {
    if (err instanceof ProtocolValidationError) {
      return { ok: false, error: { code: err.code, message: err.message } };
    }
    return { ok: false, error: { code: ErrorCode.INVALID_MESSAGE, message: '消息解析失败' } };
  }
}

/** Strictly validate an already-parsed client message object (also enforces JSON size bound). */
export function validateClientWsMessage(input: unknown): ClientWsMessage {
  let raw: string;
  try {
    raw = JSON.stringify(input);
  } catch {
    throw new ProtocolValidationError(ErrorCode.INVALID_MESSAGE, '消息不可序列化');
  }
  return parseClientWsMessage(raw);
}

// ---------------------------------------------------------------------------
// Server -> Client events
// ---------------------------------------------------------------------------

export interface ServerEventBase {
  version: number;
  serverTime: number;
  roomId?: string;
  gameId?: string;
  deadlineAt?: number | null;
  [extra: string]: unknown;
}

export interface RoomChangedEvent extends ServerEventBase {
  type: 'roomChanged';
  roomCode?: string;
  room?: unknown;
  seats?: unknown[];
  mode?: GameMode;
  status?: RoomStatus;
}

export interface StartedEvent extends ServerEventBase {
  type: 'started';
  gameId: string;
  rulesVersion?: RulesVersion;
  snapshot?: unknown;
  seatsOrder?: SeatLetter[];
}

export interface RolledEvent extends ServerEventBase {
  type: 'rolled';
  seat: SeatLetter;
  rollId: number;
  value: number;
  dice?: number | number[];
  isBonusRoll: boolean;
  legalMoves?: unknown[];
  deadlineAt: number;
}

export interface ResolvedEvent extends ServerEventBase {
  type: 'resolved';
  seat: SeatLetter;
  rollId?: number;
  move?: unknown;
  events?: unknown[];
  nextPhase?: string;
  snapshot?: unknown;
}

export interface TakeoverEvent extends ServerEventBase {
  type: 'takeover';
  seat: SeatLetter;
  takeover: boolean;
  reason?: 'offline' | 'timeout' | 'voluntary-leave' | 'reconnected';
  playerId?: string;
}

export interface FinishedEvent extends ServerEventBase {
  type: 'finished';
  winner: SeatLetter | null;
  reason?: string;
  rankings?: SeatLetter[];
  finalNetWorth?: Record<string, number>;
  snapshot?: unknown;
}

export interface SnapshotEvent extends ServerEventBase {
  type: 'snapshot';
  snapshot: unknown;
  roomId: string;
  gameId?: string;
}

export interface RejectedEvent extends ServerEventBase {
  type: 'rejected';
  code: ErrorCode;
  message: string;
  requestId?: string;
  latestVersion: number;
}

export interface KickedEvent extends ServerEventBase {
  type: 'kicked';
  reason: string;
}

export interface PongEvent extends ServerEventBase {
  type: 'pong';
  clientTime?: number;
}

export type ServerWsEvent =
  | RoomChangedEvent
  | StartedEvent
  | RolledEvent
  | ResolvedEvent
  | TakeoverEvent
  | FinishedEvent
  | SnapshotEvent
  | RejectedEvent
  | KickedEvent
  | PongEvent;

export type ServerWsEventType = ServerWsEvent['type'];

export function serializeServerWsEvent(event: ServerWsEvent): string {
  return JSON.stringify(event);
}

export function isServerWsEvent(input: unknown): input is ServerWsEvent {
  if (!isPlainObject(input)) return false;
  if (typeof input.type !== 'string') return false;
  const validTypes: ServerWsEventType[] = [
    'roomChanged',
    'started',
    'rolled',
    'resolved',
    'takeover',
    'finished',
    'snapshot',
    'rejected',
    'kicked',
    'pong',
  ];
  if (!validTypes.includes(input.type as ServerWsEventType)) return false;
  if (typeof input.version !== 'number' || !Number.isFinite(input.version)) return false;
  if (typeof input.serverTime !== 'number' || !Number.isFinite(input.serverTime)) return false;
  return true;
}

export function makeServerEventBase(version: number, serverTime: number, extra?: Partial<ServerEventBase>): ServerEventBase {
  return { version, serverTime, ...extra };
}
