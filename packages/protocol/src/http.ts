import type { ErrorCode, GameMode, RulesVersion } from './constants.js';

export type SeatLetter = 'A' | 'B' | 'C' | 'D';
export type RoomStatus = 'waiting' | 'playing' | 'finished' | 'closed' | 'aborted';

export interface ResumableRoomInfo {
  roomCode: string;
  seat: SeatLetter;
  gameId?: string;
  status: RoomStatus;
  version?: number;
}

export interface SessionResponse {
  playerId: string;
  nickname?: string;
  csrfToken?: string;
  resumableRoom?: ResumableRoomInfo | null;
  roomCode?: string | null;
  seat?: SeatLetter | null;
}

export interface CreateRoomRequest {
  mode: GameMode;
  playerCount: number;
  nickname: string;
  requestId: string;
}

export interface RoomSeatSummary {
  seat: SeatLetter;
  nickname?: string | null;
  isBot?: boolean;
  isHost?: boolean;
  ready?: boolean;
  connected?: boolean;
  occupied?: boolean;
}

export interface RoomSummary {
  roomCode: string;
  code?: string;
  rulesVersion: RulesVersion;
  mode: GameMode;
  status: RoomStatus;
  playerCount: number;
  maxPlayers: number;
  hostName: string;
  seats?: RoomSeatSummary[];
  version?: number;
}

export interface CreateRoomResponse {
  roomCode: string;
  inviteUrl: string;
  invitePath: string;
  room: RoomSummary;
  snapshot?: RoomSummary;
}

/**
 * GET /api/rooms/{code} — only mode, status, host display name and player count (plus room code/meta).
 * Must never include session identifiers or playerIds.
 */
export interface RoomPreviewResponse {
  roomCode: string;
  mode: GameMode;
  status: RoomStatus;
  hostName: string;
  playerCount: number;
  maxPlayers: number;
  rulesVersion?: RulesVersion;
}

export interface JoinRoomRequest {
  nickname: string;
  requestId: string;
}

export interface JoinRoomResponse {
  roomCode: string;
  joined: boolean;
  seat?: SeatLetter | null;
  seatIndex?: number;
  status: RoomStatus;
  reason?: string;
  errorCode?: ErrorCode;
  room?: RoomSummary;
  snapshot?: RoomSummary;
}

export interface ErrorResponse {
  code: ErrorCode;
  error?: ErrorCode;
  message: string;
  latestVersion?: number;
  details?: Record<string, unknown>;
}
