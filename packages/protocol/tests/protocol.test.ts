import { describe, expect, it } from 'vitest';
import {
  ErrorCode,
  generateRoomCode,
  isServerWsEvent,
  isValidNickname,
  isValidRoomCode,
  MAX_WS_MESSAGE_BYTES,
  normalizeRoomCode,
  parseClientWsMessage,
  ProtocolValidationError,
  ROOM_CODE_ALPHABET,
  RULES_VERSION_ISLANDS,
  RULES_VERSION_TRADE,
  sanitizeNickname,
  serializeServerWsEvent,
  tryParseClientWsMessage,
  utf8ByteLength,
  validateClientWsMessage,
  validateNickname,
  type ClientWsMessage,
  type CreateRoomRequest,
  type CreateRoomResponse,
  type ErrorResponse,
  type JoinRoomRequest,
  type JoinRoomResponse,
  type RoomPreviewResponse,
  type ServerWsEvent,
  type SessionResponse,
} from '../src/index.js';

describe('protocol 常量与规则版本', () => {
  it('导出正确的规则版本与房号字符集', () => {
    expect(RULES_VERSION_ISLANDS).toBe('islands-2');
    expect(RULES_VERSION_TRADE).toBe('trade-2');
    expect(ROOM_CODE_ALPHABET).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
    expect(ROOM_CODE_ALPHABET).toHaveLength(32);
    for (const ch of ['0', '1', 'I', 'O']) {
      expect(ROOM_CODE_ALPHABET).not.toContain(ch);
    }
    expect(MAX_WS_MESSAGE_BYTES).toBe(8192);
    expect(ErrorCode.ROOM_NOT_FOUND).toBe('ROOM_NOT_FOUND');
    expect(ErrorCode.ROOM_FULL).toBe('ROOM_FULL');
    expect(ErrorCode.ROOM_ALREADY_STARTED).toBe('ROOM_ALREADY_STARTED');
    expect(ErrorCode.ROOM_EXPIRED).toBe('ROOM_EXPIRED');
    expect(ErrorCode.VERSION_MISMATCH).toBe('VERSION_MISMATCH');
    expect(ErrorCode.INVALID_ACTION).toBe('INVALID_ACTION');
    expect(ErrorCode.NOT_YOUR_TURN).toBe('NOT_YOUR_TURN');
    expect(ErrorCode.IDEMPOTENCY_CONFLICT).toBe('IDEMPOTENCY_CONFLICT');
    expect(ErrorCode.UNAUTHORIZED).toBe('UNAUTHORIZED');
    expect(ErrorCode.RATE_LIMITED).toBe('RATE_LIMITED');
    expect(ErrorCode.PAYLOAD_TOO_LARGE).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('房间代码生成与校验', () => {
  it('生成 6 位大写合法房号，排除 0, 1, I, O；大小写规范化', () => {
    for (let i = 0; i < 1000; i++) {
      const code = generateRoomCode();
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
      expect(isValidRoomCode(code)).toBe(true);
      expect(normalizeRoomCode(code.toLowerCase())).toBe(code);
    }
    expect(generateRoomCode(() => 0)).toBe('AAAAAA');
    expect(generateRoomCode(() => 0.999999)).toBe('999999');

    expect(isValidRoomCode('6K3J7P')).toBe(true);
    expect(isValidRoomCode('6K3J7O')).toBe(false);
    expect(isValidRoomCode('6K3J7I')).toBe(false);
    expect(isValidRoomCode('6K3J70')).toBe(false);
    expect(isValidRoomCode('6K3J71')).toBe(false);
    expect(isValidRoomCode('6k3j7p')).toBe(false);
    expect(isValidRoomCode('6K3J7')).toBe(false);
    expect(isValidRoomCode('6K3J7PP')).toBe(false);
    expect(isValidRoomCode(' 6K3J7P')).toBe(false);
  });
});

describe('昵称校验与清洗（1～12 可见字符，纯文本）', () => {
  it('合法昵称通过，空昵称和超长昵称拒绝', () => {
    expect(isValidNickname('海鸥')).toBe(true);
    expect(isValidNickname('A')).toBe(true);
    expect(isValidNickname('十二个字符刚好够长的昵称')).toBe(true); // 12 chars
    expect(Array.from('十二个字符刚好够长的昵称')).toHaveLength(12);
    expect(isValidNickname('')).toBe(false);
    expect(isValidNickname('   ')).toBe(false);
    expect(isValidNickname('abcdefghijklm')).toBe(false); // 13
    expect(isValidNickname(123)).toBe(false);

    const emoji = '🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂';
    expect(isValidNickname(emoji)).toBe(true); // Array.from counts code points = 12
    expect(validateNickname(emoji + '🙂').valid).toBe(false);
  });

  it('去除控制符、零宽字符、换行与多余空白，截断至 12 码点且不执行 HTML', () => {
    expect(sanitizeNickname('  小\u200B鸥\n\t 号  ')).toBe('小鸥 号');
    expect(sanitizeNickname('\u0000\u0007abc\u2028def\ufeff')).toBe('abcdef');
    expect(sanitizeNickname('abcdefghijklmnop')).toBe('abcdefghijkl');
    expect(sanitizeNickname('<b>x</b>')).toBe('<b>x</b>'); // plain text preserved, not executed
    const res = validateNickname('   ');
    expect(res.valid).toBe(false);
    expect(res.nickname).toBe('');
  });
});

describe('WebSocket 客户端消息解析与严格校验', () => {
  it('接受全部 10 种合法客户端消息类型', () => {
    const messages: ClientWsMessage[] = [
      { type: 'ready', ready: true },
      { type: 'ready', ready: false, requestId: 'r-1' },
      { type: 'addBot', seat: 'B' },
      { type: 'removeBot', seat: 'C' },
      { type: 'start' },
      { type: 'start', roomId: 'room_1' },
      { type: 'roll', gameId: 'g_1', rollId: 3, expectedVersion: 10, requestId: 'req-1' },
      {
        type: 'move',
        gameId: 'g_42',
        rollId: 18,
        expectedVersion: 36,
        requestId: 'action-18-a1',
        planeId: 'A-1',
        delta: -1,
      },
      { type: 'leave' },
      { type: 'leave', confirm: true },
      { type: 'rematch' },
      { type: 'resume', roomCode: '6K3J7P', lastVersion: 5 },
      { type: 'ping' },
      { type: 'ping', clientTime: 1720000000000 },
    ];
    for (const m of messages) {
      const parsed = parseClientWsMessage(JSON.stringify(m));
      expect(parsed.type).toBe(m.type);
      expect(validateClientWsMessage(m)).toBeTruthy();
    }
    expect(parseClientWsMessage('{"type":"move","gameId":"g","rollId":1,"expectedVersion":2,"requestId":"r","planeId":"A-2","delta":0}').delta).toBe(0);
  });

  it('拒绝非法字段类型、范围、机号与越界 delta', () => {
    const bad: unknown[] = [
      { type: 'ready', ready: 'yes' },
      { type: 'ready' },
      { type: 'addBot', seat: 'E' },
      { type: 'move', gameId: 'g', rollId: 1, expectedVersion: 1, requestId: 'r', planeId: 'X-1', delta: 0 },
      { type: 'move', gameId: 'g', rollId: 1, expectedVersion: 1, requestId: 'r', planeId: 'A-9', delta: 0 },
      { type: 'move', gameId: 'g', rollId: 1, expectedVersion: 1, requestId: 'r', planeId: 'A-1', delta: 2 },
      { type: 'move', gameId: 'g', rollId: 1, expectedVersion: 1, requestId: 'r', planeId: 'A-1', delta: -2 },
      { type: 'move', gameId: 'g', rollId: 0, expectedVersion: 1, requestId: 'r', planeId: 'A-1', delta: 0 },
      { type: 'move', gameId: 'g', rollId: 1, expectedVersion: -1, requestId: 'r', planeId: 'A-1', delta: 0 },
      { type: 'roll', gameId: 'g', rollId: 1.5, expectedVersion: 1, requestId: 'r' },
      { type: 'roll', gameId: '', rollId: 1, expectedVersion: 1, requestId: 'r' },
      { type: 'resume', roomCode: 'BADCODE' },
      { type: 'resume', roomCode: '6K3J7O' },
      { type: 'ping', clientTime: -5 },
      { type: 'unknownType' },
    ];
    for (const obj of bad) {
      expect(() => parseClientWsMessage(JSON.stringify(obj))).toThrow(ProtocolValidationError);
      expect(tryParseClientWsMessage(JSON.stringify(obj)).ok).toBe(false);
    }
  });

  it('拒绝非 JSON、非对象、数组与 null', () => {
    for (const raw of ['', '{bad json', 'null', '[]', '"hello"', '123', 'true']) {
      expect(() => parseClientWsMessage(raw)).toThrow(ProtocolValidationError);
    }
  });

  it('超长消息（> 8 KiB UTF-8 字节，含多字节中文边界）返回 PAYLOAD_TOO_LARGE', () => {
    // Construct a message whose raw JSON size exceeds 8 KiB via padding field
    const huge = JSON.stringify({ type: 'ping', padding: 'x'.repeat(8192) });
    expect(utf8ByteLength(huge)).toBeGreaterThan(8192);
    try {
      parseClientWsMessage(huge);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(ProtocolValidationError);
      expect((err as ProtocolValidationError).code).toBe(ErrorCode.PAYLOAD_TOO_LARGE);
    }

    // Multi-byte chars counted by UTF-8 byte length (not JS .length): 3000 Chinese chars = 9000 bytes but length 3000
    const chineseHuge = JSON.stringify({ type: 'ping', note: '鸥'.repeat(3000) });
    expect(chineseHuge.length).toBeLessThan(8192);
    expect(utf8ByteLength(chineseHuge)).toBeGreaterThan(8192);
    expect(() => parseClientWsMessage(chineseHuge)).toThrowError(/8 KiB/);

    // Exactly at limit should pass byte check
    const exactPadding = 'a'.repeat(8192 - utf8ByteLength(JSON.stringify({ type: 'ping', pad: '' })));
    const exact = JSON.stringify({ type: 'ping', pad: exactPadding });
    expect(utf8ByteLength(exact)).toBe(8192);
    expect(parseClientWsMessage(exact).type).toBe('ping');
  });
});

describe('服务端事件与 HTTP 类型契约', () => {
  it('ServerWsEvent 全部 10 种事件可序列化并通过守卫', () => {
    const now = 1720000000000;
    const events: ServerWsEvent[] = [
      { type: 'roomChanged', version: 1, serverTime: now, status: 'waiting' },
      { type: 'started', version: 2, serverTime: now, gameId: 'g_1', rulesVersion: RULES_VERSION_ISLANDS },
      { type: 'rolled', version: 3, serverTime: now, seat: 'A', rollId: 1, value: 6, isBonusRoll: false, deadlineAt: now + 20000 },
      { type: 'resolved', version: 4, serverTime: now, seat: 'A', nextPhase: 'awaiting-roll' },
      { type: 'takeover', version: 5, serverTime: now, seat: 'B', takeover: true },
      { type: 'finished', version: 6, serverTime: now, winner: 'A' },
      { type: 'snapshot', version: 7, serverTime: now, roomId: 'r_1', snapshot: { version: 7 } },
      { type: 'rejected', version: 7, serverTime: now, code: ErrorCode.VERSION_MISMATCH, message: '过期版本', latestVersion: 7 },
      { type: 'kicked', version: 8, serverTime: now, reason: '已在其他页面继续' },
      { type: 'pong', version: 8, serverTime: now },
    ];
    for (const e of events) {
      const raw = serializeServerWsEvent(e);
      const back: unknown = JSON.parse(raw);
      expect(isServerWsEvent(back)).toBe(true);
    }
    expect(isServerWsEvent({ type: 'bogus', version: 1, serverTime: now })).toBe(false);
    expect(isServerWsEvent({ type: 'pong', version: '1', serverTime: now })).toBe(false);
  });

  it('HTTP API 接口类型形状满足设计文档', () => {
    const session: SessionResponse = { playerId: 'p_123', resumableRoom: null };
    const createReq: CreateRoomRequest = { mode: 'express', playerCount: 2, nickname: '海鸥', requestId: 'req-c1' };
    const createRes: CreateRoomResponse = {
      roomCode: '6K3J7P',
      inviteUrl: 'https://play.example.com/r/6K3J7P',
      invitePath: '/r/6K3J7P',
      room: {
        roomCode: '6K3J7P',
        rulesVersion: RULES_VERSION_ISLANDS,
        mode: 'express',
        status: 'waiting',
        playerCount: 2,
        maxPlayers: 2,
        hostName: '海鸥',
      },
    };
    const preview: RoomPreviewResponse = {
      roomCode: '6K3J7P',
      mode: 'express',
      status: 'waiting',
      hostName: '海鸥',
      playerCount: 1,
      maxPlayers: 2,
    };
    // Preview must not leak session identifiers
    expect('playerId' in preview).toBe(false);
    expect('sessionId' in preview).toBe(false);

    const joinReq: JoinRoomRequest = { nickname: '雨燕', requestId: 'req-j1' };
    const joinRes: JoinRoomResponse = { roomCode: '6K3J7P', joined: true, seat: 'C', status: 'waiting' };
    const errRes: ErrorResponse = { code: ErrorCode.ROOM_FULL, message: '房间已满' };

    expect(session.playerId).toBe('p_123');
    expect(createReq.mode).toBe('express');
    expect(createRes.inviteUrl.endsWith('6K3J7P')).toBe(true);
    expect(joinReq.requestId).toBe('req-j1');
    expect(joinRes.seat).toBe('C');
    expect(errRes.code).toBe(ErrorCode.ROOM_FULL);
  });
});
