import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type WebSocket from 'ws';
import {
  ErrorCode,
  MAX_WS_MESSAGE_BYTES,
  ProtocolValidationError,
  RULES_VERSION_ISLANDS,
  isValidRoomCode,
  normalizeRoomCode,
  parseClientWsMessage,
  validateNickname,
  type ClientWsMessage,
  type CreateRoomRequest,
  type GameMode,
  type JoinRoomRequest,
} from '@ludo/protocol';
import { LudoDatabase } from './db.js';
import { loadServerConfig, type ServerConfig } from './config.js';
import { RATE_LIMITS, SlidingWindowLimiter, type RateLimitRule } from './rateLimit.js';
import { isOriginAllowed } from './security.js';
import { SessionService } from './sessionService.js';
import { RoomError, RoomManager, type RoomManagerOptions, type WebSocketLike } from './roomManager.js';

declare module 'fastify' {
  interface FastifyInstance {
    roomManager: RoomManager;
    db: LudoDatabase;
    sessionService: SessionService;
  }
}

export interface CreateAppOverrides extends Partial<ServerConfig> {
  roomManagerOptions?: RoomManagerOptions;
  logger?: boolean;
}

function errorPayload(code: ErrorCode, message: string, latestVersion?: number): Record<string, unknown> {
  return {
    code,
    error: code,
    message,
    ...(latestVersion !== undefined ? { latestVersion } : {}),
  };
}

export async function createApp(overrides: CreateAppOverrides = {}): Promise<FastifyInstance> {
  const config = loadServerConfig(overrides);
  const app = Fastify({
    logger: overrides.logger ?? false,
    bodyLimit: MAX_WS_MESSAGE_BYTES * 4,
  });

  const db = new LudoDatabase(config.dbPath);
  const sessionService = new SessionService(db, config.cookieSecure);
  const roomManager = new RoomManager(db, config, overrides.roomManagerOptions);
  roomManager.recoverFromDatabase();
  const limiter = new SlidingWindowLimiter();

  app.decorate('db', db);
  app.decorate('sessionService', sessionService);
  app.decorate('roomManager', roomManager);

  await app.register(fastifyCookie);
  await app.register(fastifyWebsocket, {
    options: {
      maxPayload: MAX_WS_MESSAGE_BYTES,
    },
  });

  if (config.webDistDir && existsSync(join(config.webDistDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: config.webDistDir,
      maxAge: 0,
      setHeaders: (res, filePath) => {
        if (/[\\/]assets[\\/]/.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/') && !req.url.startsWith('/ws')) {
        return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
      }
      return reply.code(404).send(errorPayload(ErrorCode.ROOM_NOT_FOUND, '接口不存在'));
    });
  }

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof RoomError) {
      return reply.code(err.statusCode).send(errorPayload(err.code, err.message, err.latestVersion));
    }
    app.log.error(err);
    return reply.code(500).send(errorPayload(ErrorCode.INTERNAL_ERROR, '服务器内部错误'));
  });

  // Origin check for state-changing HTTP requests and WS upgrades.
  function checkWriteOrigin(req: FastifyRequest, reply: FastifyReply): boolean {
    const origin = req.headers.origin;
    if (!origin) {
      // Non-browser / same-tooling clients without Origin: allowed only when no explicit allowlist configured.
      if (config.allowedOrigins.size === 0) return true;
      reply.code(403).send(errorPayload(ErrorCode.FORBIDDEN_ORIGIN, '缺少合法的请求来源'));
      return false;
    }
    if (!isOriginAllowed(req.headers, config.allowedOrigins)) {
      reply.code(403).send(errorPayload(ErrorCode.FORBIDDEN_ORIGIN, '请求来源不被允许'));
      return false;
    }
    return true;
  }

  function rateLimitOrReject(key: string, rule: RateLimitRule, reply: FastifyReply): boolean {
    if (!limiter.allow(key, rule)) {
      reply.code(429).send(errorPayload(ErrorCode.RATE_LIMITED, '操作过于频繁，请稍后再试'));
      return false;
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // HTTP routes
  // -------------------------------------------------------------------------

  app.get('/api/health', async () => ({
    ok: true,
    rulesVersion: RULES_VERSION_ISLANDS,
    serverTime: Date.now(),
  }));

  app.post('/api/session', async (req, reply) => {
    if (!checkWriteOrigin(req, reply)) return;
    if (!rateLimitOrReject(`session:${req.ip}`, { windowMs: 60_000, max: 60 }, reply)) return;
    const body = (req.body ?? {}) as { nickname?: string };
    let nickname: string | undefined;
    if (body.nickname !== undefined) {
      const check = validateNickname(body.nickname);
      if (!check.valid) {
        return reply.code(400).send(errorPayload(ErrorCode.INVALID_NICKNAME, check.reason ?? '昵称非法'));
      }
      nickname = check.nickname;
    }
    const session = sessionService.ensureSession(req, reply, nickname);
    const resumable = roomManager.getResumableRoomForPlayer(session.playerId);
    return reply.send({
      playerId: session.playerId,
      nickname: session.nickname,
      csrfToken: session.csrfToken,
      resumableRoom: resumable,
      roomCode: resumable?.roomCode ?? null,
      seat: resumable?.seat ?? null,
    });
  });

  app.post('/api/rooms', async (req, reply) => {
    if (!checkWriteOrigin(req, reply)) return;
    const session = sessionService.getFromRequest(req);
    if (!session) {
      return reply.code(401).send(errorPayload(ErrorCode.UNAUTHORIZED, '请先建立会话'));
    }
    if (!sessionService.verifyCsrf(req, session)) {
      return reply.code(403).send(errorPayload(ErrorCode.CSRF_REJECTED, 'CSRF 校验失败'));
    }
    if (!rateLimitOrReject(`create:${session.playerId}:${req.ip}`, RATE_LIMITS.createRoom, reply)) return;

    const body = (req.body ?? {}) as Partial<CreateRoomRequest>;
    const nickname = body.nickname ?? session.nickname;
    const nickCheck = validateNickname(nickname);
    if (!nickCheck.valid) {
      return reply.code(400).send(errorPayload(ErrorCode.INVALID_NICKNAME, nickCheck.reason ?? '昵称非法'));
    }
    if (body.nickname && body.nickname !== session.nickname) {
      sessionService.updateNickname(session, nickCheck.nickname);
    }
    const mode: GameMode = body.mode === 'classic' ? 'classic' : 'express';
    const result = roomManager.createRoom(session.playerId, {
      mode,
      playerCount: body.playerCount ?? 2,
      nickname: nickCheck.nickname,
      ...(body.requestId ? { requestId: body.requestId } : {}),
    });
    return reply.code(200).send(result);
  });

  app.get<{ Params: { code: string } }>('/api/rooms/:code', async (req, reply) => {
    if (!rateLimitOrReject(`preview:${req.ip}`, RATE_LIMITS.previewRoom, reply)) return;
    const code = normalizeRoomCode(req.params.code);
    if (!isValidRoomCode(code)) {
      return reply.code(400).send(errorPayload(ErrorCode.INVALID_ROOM_CODE, '房号格式不正确'));
    }
    try {
      return reply.send(roomManager.getRoomPreview(code));
    } catch (err) {
      if (err instanceof RoomError) {
        return reply.code(err.statusCode).send(errorPayload(err.code, err.message, err.latestVersion));
      }
      throw err;
    }
  });

  app.post<{ Params: { code: string } }>('/api/rooms/:code/join', async (req, reply) => {
    if (!checkWriteOrigin(req, reply)) return;
    const session = sessionService.getFromRequest(req);
    if (!session) {
      return reply.code(401).send(errorPayload(ErrorCode.UNAUTHORIZED, '请先建立会话'));
    }
    if (!sessionService.verifyCsrf(req, session)) {
      return reply.code(403).send(errorPayload(ErrorCode.CSRF_REJECTED, 'CSRF 校验失败'));
    }
    if (!rateLimitOrReject(`join:${session.playerId}:${req.ip}`, RATE_LIMITS.joinRoom, reply)) return;

    const code = normalizeRoomCode(req.params.code);
    const body = (req.body ?? {}) as Partial<JoinRoomRequest>;
    const nickname = body.nickname ?? session.nickname;
    const nickCheck = validateNickname(nickname);
    if (!nickCheck.valid) {
      return reply.code(400).send(errorPayload(ErrorCode.INVALID_NICKNAME, nickCheck.reason ?? '昵称非法'));
    }
    if (body.nickname && body.nickname !== session.nickname) {
      sessionService.updateNickname(session, nickCheck.nickname);
    }
    try {
      const result = roomManager.joinRoom(session.playerId, code, {
        nickname: nickCheck.nickname,
        ...(body.requestId ? { requestId: body.requestId } : {}),
      });
      return reply.send(result);
    } catch (err) {
      if (err instanceof RoomError) {
        return reply.code(err.statusCode).send(errorPayload(err.code, err.message, err.latestVersion));
      }
      throw err;
    }
  });

  // -------------------------------------------------------------------------
  // WebSocket route
  // -------------------------------------------------------------------------

  app.get('/ws', {
    websocket: true,
    preValidation: async (req, reply) => {
      const origin = req.headers.origin;
      if (origin && !isOriginAllowed(req.headers, config.allowedOrigins)) {
        reply.code(403).send(errorPayload(ErrorCode.FORBIDDEN_ORIGIN, 'WebSocket 来源不被允许'));
        return reply;
      }
      if (!origin && config.allowedOrigins.size > 0) {
        reply.code(403).send(errorPayload(ErrorCode.FORBIDDEN_ORIGIN, '缺少 WebSocket 来源'));
        return reply;
      }
      const session = sessionService.getFromRawCookieHeader(req.headers.cookie);
      if (!session) {
        reply.code(401).send(errorPayload(ErrorCode.UNAUTHORIZED, '未登录或会话无效'));
        return reply;
      }
    },
  }, (socket: WebSocket, request: FastifyRequest) => {
    const session = sessionService.getFromRawCookieHeader(request.headers.cookie);
    if (!session) {
      socket.close(4401, 'unauthorized');
      return;
    }
    const playerId = session.playerId;
    const wsLike: WebSocketLike = socket as unknown as WebSocketLike;
    const query = (request.query ?? {}) as Record<string, unknown>;
    const queryRoom = typeof query.room === 'string' ? normalizeRoomCode(query.room) : '';

    let subscribedRoom = '';
    if (queryRoom && isValidRoomCode(queryRoom)) {
      if (roomManager.attachSocket(queryRoom, playerId, wsLike)) {
        subscribedRoom = queryRoom;
      }
    }

    let lastSeenAt = Date.now();
    const pingTimer = setInterval(() => {
      if (socket.readyState !== 1) return;
      if (Date.now() - lastSeenAt > config.timers.pingTimeoutMs) {
        try {
          socket.terminate();
        } catch {
          // ignore
        }
        return;
      }
      try {
        socket.ping();
      } catch {
        // ignore
      }
    }, Math.max(50, config.timers.pingIntervalMs));
    pingTimer.unref?.();

    socket.on('pong', () => {
      lastSeenAt = Date.now();
    });

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      lastSeenAt = Date.now();
      const buf = Array.isArray(raw) ? Buffer.concat(raw) : Buffer.isBuffer(raw) ? raw : Buffer.from(new Uint8Array(raw));
      if (buf.byteLength > MAX_WS_MESSAGE_BYTES) {
        roomManager.handleClientMessage(subscribedRoom, playerId, { type: 'ping' }, wsLike);
        socket.close(1009, 'message too large');
        return;
      }
      if (!limiter.allow(`ws:${playerId}`, RATE_LIMITS.wsMessage)) {
        const ev = {
          type: 'rejected',
          code: ErrorCode.RATE_LIMITED,
          message: '消息发送过于频繁',
          version: 0,
          latestVersion: 0,
          serverTime: Date.now(),
        };
        if (socket.readyState === 1) socket.send(JSON.stringify(ev));
        return;
      }

      let msg: ClientWsMessage;
      try {
        msg = parseClientWsMessage(buf.toString('utf8'));
      } catch (err) {
        const code = err instanceof ProtocolValidationError ? err.code : ErrorCode.INVALID_MESSAGE;
        const message = err instanceof Error ? err.message : '消息格式非法';
        const ev = { type: 'rejected', code, message, version: 0, latestVersion: 0, serverTime: Date.now() };
        if (socket.readyState === 1) socket.send(JSON.stringify(ev));
        return;
      }

      if (msg.type === 'resume') {
        const target = normalizeRoomCode(msg.roomCode);
        if (subscribedRoom && subscribedRoom !== target) {
          roomManager.detachSocket(subscribedRoom, playerId, wsLike);
        }
        subscribedRoom = target;
        roomManager.handleClientMessage(target, playerId, msg, wsLike);
        return;
      }

      const effectiveRoom = subscribedRoom || queryRoom;
      if (!subscribedRoom && effectiveRoom) subscribedRoom = effectiveRoom;
      roomManager.handleClientMessage(effectiveRoom, playerId, msg, wsLike);
    });

    const cleanup = () => {
      clearInterval(pingTimer);
      if (subscribedRoom) roomManager.detachSocket(subscribedRoom, playerId, wsLike);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  app.addHook('onClose', async () => {
    roomManager.dispose();
    db.close();
  });

  return app;
}
