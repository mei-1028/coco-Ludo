import type {
  CreateRoomRequest,
  CreateRoomResponse,
  ErrorResponse,
  JoinRoomRequest,
  JoinRoomResponse,
  RoomPreviewResponse,
  SessionResponse,
} from '@ludo/protocol';

export interface SessionWithCsrf extends SessionResponse {
  csrfToken?: string;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly latestVersion?: number;

  constructor(status: number, message: string, code?: string, latestVersion?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.latestVersion = latestVersion;
  }
}

let cachedCsrfToken = '';
let cachedSession: SessionWithCsrf | null = null;

export function getCachedSession(): SessionWithCsrf | null {
  return cachedSession;
}

export function createRequestId(prefix = 'req'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 12)
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (cachedCsrfToken && init.method && init.method !== 'GET' && init.method !== 'HEAD') {
    headers.set('x-ludo-csrf', cachedCsrfToken);
  }
  const res = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    headers,
  });
  const body = await parseJsonSafe<T & Partial<ErrorResponse>>(res);
  if (!res.ok) {
    const msg = body?.message || `请求失败 (${res.status})`;
    throw new ApiError(res.status, msg, body?.code ?? body?.error, body?.latestVersion);
  }
  if (body === null) {
    throw new ApiError(res.status, '服务端返回空响应');
  }
  return body;
}

export async function ensureSession(nickname?: string): Promise<SessionWithCsrf> {
  const res = await requestJson<SessionWithCsrf>('/api/session', {
    method: 'POST',
    body: JSON.stringify(nickname ? { nickname } : {}),
  });
  if (res.csrfToken) cachedCsrfToken = res.csrfToken;
  cachedSession = res;
  return res;
}

export async function createRoom(req: Omit<CreateRoomRequest, 'requestId'> & { requestId?: string }): Promise<CreateRoomResponse> {
  if (!cachedCsrfToken) {
    await ensureSession(req.nickname);
  }
  return requestJson<CreateRoomResponse>('/api/rooms', {
    method: 'POST',
    body: JSON.stringify({
      ...req,
      requestId: req.requestId ?? createRequestId('create'),
    }),
  });
}

export async function getRoomPreview(code: string): Promise<RoomPreviewResponse> {
  const clean = encodeURIComponent(code.trim().toUpperCase());
  return requestJson<RoomPreviewResponse>(`/api/rooms/${clean}`, { method: 'GET' });
}

export async function joinRoom(
  code: string,
  req: Omit<JoinRoomRequest, 'requestId'> & { requestId?: string },
): Promise<JoinRoomResponse> {
  if (!cachedCsrfToken) {
    await ensureSession(req.nickname);
  }
  const clean = encodeURIComponent(code.trim().toUpperCase());
  return requestJson<JoinRoomResponse>(`/api/rooms/${clean}/join`, {
    method: 'POST',
    body: JSON.stringify({
      ...req,
      requestId: req.requestId ?? createRequestId('join'),
    }),
  });
}
