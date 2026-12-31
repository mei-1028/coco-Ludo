import type { Seat } from '../types.js';
import { nextSeatInOrder, SEATS, seatIndex } from '../types.js';
import {
  absoluteGrid,
  coordForProgress,
  enabledSeatsForCount,
  getActiveSafeGrids,
  ISLANDS_RULES_VERSION,
  JUMP_NATURAL_LANDINGS,
  type IslandsMode,
} from './board.js';
import type {
  IslandsEvent,
  IslandsState,
  IslandsTeamState,
  LegalMove,
  MovePreview,
  PlaneId,
  PlaneState,
} from './types.js';

export const FORCED_TICKET_PROMPT = '原骰 4，须用 1 张风票调到 5 起飞，不能跳过';
export const STOP_AT_ENTRY_TEXT = '停在入口（不连飞）';
export const MAX_TICKETS = 2;
export const DELIVERED_PROGRESS = 57;
export const TAKEOFF_DELTAS: readonly number[] = [0, -1, 1];

export function createIslandsGame(
  options: {
    mode?: IslandsMode;
    playerCount?: number;
    activeSeats?: Seat[];
    gameId?: string;
    startSeat?: Seat;
    seatsOrder?: Seat[];
  } = {},
): IslandsState {
  const mode: IslandsMode = options.mode ?? 'express';
  const activeSeats = options.activeSeats ? [...options.activeSeats] : enabledSeatsForCount(options.playerCount ?? 2);
  if (activeSeats.length < 2 || activeSeats.length > 4) {
    throw new Error('activeSeats must have 2..4 seats');
  }
  const planesPerTeam = mode === 'express' ? 2 : 4;
  const planes: PlaneState[] = [];
  const teams = {} as Record<Seat, IslandsTeamState>;
  for (const seat of SEATS) {
    const inGame = activeSeats.includes(seat);
    teams[seat] = {
      seat,
      tickets: inGame && mode === 'express' ? 1 : 0,
      emptyStreak: 0,
      deliveredCount: 0,
    };
    if (!inGame) continue;
    for (let i = 1; i <= planesPerTeam; i++) {
      planes.push({
        id: `${seat}-${i}` as PlaneId,
        seat,
        number: i,
        progress: i === 1 ? 0 : -1,
      });
    }
  }
  const currentSeat =
    options.startSeat && activeSeats.includes(options.startSeat)
      ? options.startSeat
      : (options.seatsOrder?.find((s) => activeSeats.includes(s)) ?? activeSeats[0]!);

  return {
    rulesVersion: ISLANDS_RULES_VERSION,
    gameId: options.gameId ?? 'local-game',
    mode,
    playerCount: activeSeats.length,
    activeSeats,
    safeGrids: getActiveSafeGrids(activeSeats),
    version: 1,
    rollId: 1,
    teams,
    planes,
    currentSeat,
    lastRoll: null,
    isBonusRoll: false,
    phase: 'awaiting-roll',
    winner: null,
    totalRolls: 0,
  };
}

export function cloneIslandsState(state: IslandsState): IslandsState {
  const teams = {} as Record<Seat, IslandsTeamState>;
  for (const s of SEATS) {
    teams[s] = { ...state.teams[s] };
  }
  return {
    ...state,
    activeSeats: [...state.activeSeats],
    safeGrids: [...state.safeGrids],
    teams,
    planes: state.planes.map((p) => ({ ...p })),
  };
}

export function isFreeTakeoffEligible(state: IslandsState, seat: Seat): boolean {
  return state.teams[seat].emptyStreak >= 2;
}

export function getTeamDeliveredTarget(state: IslandsState): number {
  return state.mode === 'express' ? 2 : 4;
}

export interface ComputePreviewInput {
  state: IslandsState;
  seat: Seat;
  originProgress: number;
  delta: number;
  isTakeoff: boolean;
  originalRoll: number;
  isFreeTakeoff?: boolean;
}

/**
 * Pure preview of a single plane action: natural landing, bounce, flyover,
 * collisions and ticket compensation — without mutating state.
 */
export function computeMovePreview(input: ComputePreviewInput): MovePreview {
  const { state, seat, originProgress, originalRoll, isTakeoff, isFreeTakeoff } = input;
  const team = state.teams[seat];
  const delta = isFreeTakeoff ? 0 : input.delta;
  const ticketCost = isFreeTakeoff ? 0 : state.mode === 'express' && delta !== 0 ? 1 : 0;

  let naturalProgress: number;
  if (isTakeoff) {
    naturalProgress = 0;
  } else {
    naturalProgress = originProgress + originalRoll + delta;
  }

  let bounced = false;
  let bounceCells = 0;
  let afterBounce = naturalProgress;
  if (!isTakeoff && naturalProgress > DELIVERED_PROGRESS) {
    bounced = true;
    afterBounce = 2 * DELIVERED_PROGRESS - naturalProgress;
    bounceCells = naturalProgress - DELIVERED_PROGRESS;
  }

  let finalProgress = afterBounce;
  let flyoverType: MovePreview['flyoverType'] = 'none';
  const notes: string[] = [];

  if (!isTakeoff && afterBounce <= 50) {
    if (afterBounce === 20) {
      finalProgress = 32;
      flyoverType = 'cross-sea';
      notes.push('跨海飞行 20 → 32');
    } else if (JUMP_NATURAL_LANDINGS.has(afterBounce)) {
      finalProgress = afterBounce + 4;
      flyoverType = afterBounce === 16 ? 'stop-at-entry' : 'jump';
      if (afterBounce === 16) {
        notes.push(STOP_AT_ENTRY_TEXT);
      } else {
        notes.push(`跳色前进 4 格（${afterBounce} → ${finalProgress}）`);
      }
    }
  }

  if (bounced) {
    notes.push(`回弹 ${bounceCells} 格`);
  }

  const segments: number[][] = [];
  if (isTakeoff) {
    segments.push([originProgress, 0]);
  } else {
    segments.push([originProgress, naturalProgress]);
    if (bounced) segments.push([naturalProgress, afterBounce]);
  }
  if (finalProgress !== afterBounce) {
    segments.push([afterBounce, finalProgress]);
  }
  const coordinates = segments.map((seg) => seg.map((p) => coordForProgress(seat, p)));

  const landingGrid = finalProgress >= 0 && finalProgress <= 50 ? absoluteGrid(seat, finalProgress) : null;
  const originGrid = originProgress >= 0 && originProgress <= 50 ? absoluteGrid(seat, originProgress) : null;

  const landsInSafeHarbor = landingGrid !== null && state.safeGrids.includes(landingGrid);

  const capturedPlaneIds: PlaneId[] = [];
  const capturedBySeat: Partial<Record<Seat, number>> = {};
  if (landingGrid !== null && !landsInSafeHarbor) {
    for (const p of state.planes) {
      if (p.seat === seat || p.progress < 0 || p.progress > 50) continue;
      if (absoluteGrid(p.seat, p.progress) === landingGrid) {
        capturedPlaneIds.push(p.id);
        capturedBySeat[p.seat] = (capturedBySeat[p.seat] ?? 0) + 1;
      }
    }
  }

  const defenderTicketGain = {} as Record<Seat, number>;
  for (const s of SEATS) {
    const t = state.teams[s];
    if ((capturedBySeat[s] ?? 0) > 0 && state.mode === 'express') {
      defenderTicketGain[s] = Math.max(0, Math.min(MAX_TICKETS, t.tickets + 1) - t.tickets);
    } else {
      defenderTicketGain[s] = 0;
    }
  }

  const delivered = finalProgress === DELIVERED_PROGRESS;
  const isFirstDelivery = delivered && team.deliveredCount === 0;

  let simulatedTickets = team.tickets - ticketCost;
  let deliveryTicketGain = 0;
  if (isFirstDelivery && state.mode === 'express') {
    const nextVal = Math.min(MAX_TICKETS, simulatedTickets + 1);
    deliveryTicketGain = nextVal - simulatedTickets;
    simulatedTickets = nextVal;
  }
  const ticketsAfter = simulatedTickets;
  const ticketDelta = ticketsAfter - team.tickets;

  const teamPlaneCount = state.planes.filter((p) => p.seat === seat).length;
  const winsGame = delivered && team.deliveredCount + 1 >= teamPlaneCount;

  const progressGain = isTakeoff ? 6 : finalProgress - originProgress;

  return {
    naturalProgress,
    finalProgress,
    effectiveDelta: delta,
    flyoverType,
    segments,
    coordinates,
    bounced,
    bounceCells,
    jumped: flyoverType === 'jump' || flyoverType === 'cross-sea' || flyoverType === 'stop-at-entry',
    landingGrid,
    originGrid,
    capturedPlaneIds,
    capturedBySeat,
    defenderTicketGain,
    landsInSafeHarbor,
    delivered,
    isFirstDelivery,
    deliveryTicketGain,
    ticketDelta,
    ticketsAfter,
    winsGame,
    progressGain,
    notes,
  };
}

export function scoreIslandsMove(move: Pick<LegalMove, 'preview' | 'ticketCost'>): number {
  const p = move.preview;
  return (p.delivered ? 100 : 0) + p.capturedPlaneIds.length * 15 + p.progressGain - move.ticketCost * 3;
}

function buildCandidate(
  state: IslandsState,
  plane: PlaneState,
  delta: number,
  originalRoll: number,
  isFreeTakeoff: boolean,
): LegalMove {
  const isTakeoff = plane.progress === -1;
  const preview = computeMovePreview({
    state,
    seat: plane.seat,
    originProgress: plane.progress,
    delta: isTakeoff && isFreeTakeoff ? 0 : delta,
    isTakeoff,
    originalRoll,
    isFreeTakeoff,
  });
  const ticketCost = isTakeoff && isFreeTakeoff ? 0 : state.mode === 'express' && delta !== 0 ? 1 : 0;
  const move: LegalMove = {
    key: `${plane.id}:${delta}`,
    planeId: plane.id,
    equivalentPlaneIds: [plane.id],
    seat: plane.seat,
    fromProgress: plane.progress,
    toProgress: preview.finalProgress,
    delta,
    ticketCost,
    isTakeoff,
    isFreeTakeoff: isTakeoff && isFreeTakeoff,
    forcedTicketTakeoff: false,
    prompt: preview.flyoverType === 'stop-at-entry' ? STOP_AT_ENTRY_TEXT : null,
    preview,
    score: 0,
  };
  move.score = scoreIslandsMove(move);
  return move;
}

function previewSignature(p: MovePreview): string {
  return JSON.stringify([
    p.finalProgress,
    p.flyoverType,
    [...p.capturedPlaneIds].sort(),
    p.delivered,
    p.isFirstDelivery,
    p.ticketDelta,
    p.winsGame,
  ]);
}

function mergeEquivalentMoves(moves: LegalMove[]): LegalMove[] {
  const groups = new Map<string, LegalMove>();
  for (const m of moves) {
    const key = `${m.seat}|${m.fromProgress}|${m.toProgress}|${m.delta}|${m.ticketCost}|${previewSignature(m.preview)}`;
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { ...m, equivalentPlaneIds: [...m.equivalentPlaneIds] });
    } else {
      for (const id of m.equivalentPlaneIds) {
        if (!existing.equivalentPlaneIds.includes(id)) existing.equivalentPlaneIds.push(id);
      }
    }
  }
  return Array.from(groups.values());
}

/**
 * Enumerate all legal moves for `state.lastRoll` (or explicit `roll` override).
 */
export function getLegalMoves(state: IslandsState, roll?: number): LegalMove[] {
  if (state.phase === 'finished' || state.winner !== null) return [];
  const r = roll ?? state.lastRoll;
  if (r === null || r === undefined || !Number.isInteger(r) || r < 1 || r > 6) return [];
  if (roll === undefined && state.phase !== 'awaiting-move' && state.lastRoll === null) return [];

  const seat = state.currentSeat;
  const team = state.teams[seat];
  const freeTakeoff = isFreeTakeoffEligible(state, seat);
  const ownPlanes = state.planes
    .filter((p) => p.seat === seat && p.progress !== DELIVERED_PROGRESS)
    .sort((a, b) => a.number - b.number);

  const candidates: LegalMove[] = [];
  const allowedDeltas = (rollValue: number): number[] => {
    if (state.mode !== 'express' || team.tickets <= 0) return [0];
    return [0, -1, 1].filter((d) => rollValue + d >= 1 && rollValue + d <= 6);
  };

  for (const plane of ownPlanes) {
    if (plane.progress === -1) {
      if (freeTakeoff) {
        candidates.push(buildCandidate(state, plane, 0, r, true));
        continue;
      }
      if (r === 5 || r === 6) {
        // Already able to take off for free: do not offer duplicate ticket-wasting takeoff routes.
        candidates.push(buildCandidate(state, plane, 0, r, false));
        continue;
      }
      for (const delta of allowedDeltas(r)) {
        const effectiveRoll = r + delta;
        if (effectiveRoll === 5 || effectiveRoll === 6) {
          candidates.push(buildCandidate(state, plane, delta, r, false));
        }
      }
    } else {
      for (const delta of allowedDeltas(r)) {
        candidates.push(buildCandidate(state, plane, delta, r, false));
      }
    }
  }

  // Special boundary: no free guarantee, has ticket, ONLY apron planes, original roll r === 4.
  const hasInFlightPlane = ownPlanes.some((p) => p.progress >= 0);
  if (
    state.mode === 'express' &&
    !freeTakeoff &&
    team.tickets > 0 &&
    !hasInFlightPlane &&
    ownPlanes.length > 0 &&
    r === 4
  ) {
    const onlyPaid = candidates.filter((c) => c.isTakeoff && c.ticketCost === 1);
    for (const m of onlyPaid) {
      m.forcedTicketTakeoff = true;
      m.prompt = FORCED_TICKET_PROMPT;
    }
    return mergeEquivalentMoves(onlyPaid);
  }

  return mergeEquivalentMoves(candidates);
}

export type MoveRejectionCode =
  | 'GAME_FINISHED'
  | 'NOT_YOUR_TURN'
  | 'WRONG_PHASE'
  | 'VERSION_MISMATCH'
  | 'ILLEGAL_ROLL'
  | 'MOVE_NOT_LEGAL'
  | 'NO_LEGAL_MOVES';

export class RuleError extends Error {
  readonly code: MoveRejectionCode;
  constructor(code: MoveRejectionCode, message: string) {
    super(message);
    this.name = 'RuleError';
    this.code = code;
  }
}

export interface ApplyMoveOptions {
  expectedVersion?: number;
  seat?: Seat;
  withEvents?: boolean;
}

export interface ApplyResult {
  state: IslandsState;
  events: IslandsEvent[];
}

function advanceAfterRollResult(next: IslandsState, seat: Seat, originalRoll: number): IslandsEvent[] {
  const events: IslandsEvent[] = [];
  if (next.winner !== null) {
    next.phase = 'finished';
    return events;
  }
  if (!next.isBonusRoll && originalRoll === 6) {
    next.isBonusRoll = true;
    next.phase = 'awaiting-roll';
    next.lastRoll = null;
    next.rollId += 1;
    events.push({ type: 'bonusRoll', seat, reason: 'original-six' });
  } else {
    const to = nextSeatInOrder(seat, next.activeSeats);
    next.currentSeat = to;
    next.isBonusRoll = false;
    next.phase = 'awaiting-roll';
    next.lastRoll = null;
    next.rollId += 1;
    events.push({
      type: 'turnChanged',
      fromSeat: seat,
      toSeat: to,
      reason: originalRoll === 6 ? 'bonus-exhausted' : 'move',
    });
  }
  return events;
}

/** Record a determined dice roll r (1..6). Pure. */
export function applyIslandsRoll(
  state: IslandsState,
  roll: number,
  options: { expectedVersion?: number; withEvents?: boolean } = {},
): IslandsState | ApplyResult {
  if (state.phase !== 'awaiting-roll' || state.winner !== null) {
    throw new RuleError('WRONG_PHASE', '当前阶段不能掷骰');
  }
  if (options.expectedVersion !== undefined && options.expectedVersion !== state.version) {
    throw new RuleError('VERSION_MISMATCH', '快照版本不一致');
  }
  if (!Number.isInteger(roll) || roll < 1 || roll > 6) {
    throw new RuleError('ILLEGAL_ROLL', '骰点必须为 1..6');
  }
  const next = cloneIslandsState(state);
  next.lastRoll = roll;
  next.phase = 'awaiting-move';
  next.totalRolls += 1;
  next.version += 1;

  if (options.withEvents) {
    const events: IslandsEvent[] = [
      {
        type: 'rolled',
        seat: state.currentSeat,
        rollId: next.rollId,
        value: roll,
        isBonusRoll: state.isBonusRoll,
        freeTakeoffAvailable: isFreeTakeoffEligible(next, state.currentSeat),
      },
    ];
    return { state: next, events };
  }
  return next;
}

function applyMoveInPlace(next: IslandsState, move: LegalMove, actualPlaneId: PlaneId, events: IslandsEvent[]): void {
  const seat = next.currentSeat;
  const team = next.teams[seat];
  const r = next.lastRoll as number;
  const ticketsBefore = team.tickets;

  const preview = computeMovePreview({
    state: next,
    seat,
    originProgress: move.fromProgress,
    delta: move.delta,
    isTakeoff: move.isTakeoff,
    originalRoll: r,
    isFreeTakeoff: move.isFreeTakeoff,
  });

  // ① Deduct ticket first
  team.tickets -= move.ticketCost;

  // ②..③ Natural landing + flyover
  const plane = next.planes.find((p) => p.id === actualPlaneId);
  if (!plane) throw new RuleError('MOVE_NOT_LEGAL', '找不到对应飞机');
  plane.progress = preview.finalProgress;

  // ④ Collisions (final outer non-safe grid only)
  const victims: { planeId: PlaneId; seat: Seat; from: number }[] = [];
  for (const victimId of preview.capturedPlaneIds) {
    const victim = next.planes.find((p) => p.id === victimId);
    if (victim && victim.progress >= 0 && victim.progress <= 50) {
      victims.push({ planeId: victim.id, seat: victim.seat, from: victim.progress });
      victim.progress = -1;
    }
  }

  // ⑤ Stacking & compensation tickets (each hit team gets +1, cap 2, express only)
  const compensationBySeat: Partial<Record<Seat, number>> = {};
  if (victims.length > 0) {
    if (next.mode === 'express') {
      const hitSeats = Array.from(new Set(victims.map((v) => v.seat)));
      for (const hs of hitSeats) {
        const before = next.teams[hs].tickets;
        next.teams[hs].tickets = Math.min(MAX_TICKETS, before + 1);
        compensationBySeat[hs] = next.teams[hs].tickets - before;
      }
    }
    events.push({
      type: 'captured',
      attacker: seat,
      victims,
      compensationBySeat,
    });
  }

  // ⑥ Delivery stamp & first-delivery bonus ticket (after cost deduction)
  let deliveryTicketGain = 0;
  if (preview.delivered) {
    team.deliveredCount += 1;
    if (next.mode === 'express' && team.deliveredCount === 1) {
      const before = team.tickets;
      team.tickets = Math.min(MAX_TICKETS, team.tickets + 1);
      deliveryTicketGain = team.tickets - before;
    }
    events.push({
      type: 'delivered',
      seat,
      planeId: plane.id,
      deliveredCount: team.deliveredCount,
      ticketGain: deliveryTicketGain,
    });
  }

  team.emptyStreak = 0;

  events.unshift({
    type: 'moved',
    seat,
    planeId: plane.id,
    from: move.fromProgress,
    to: preview.finalProgress,
    delta: move.delta,
    ticketsSpent: move.ticketCost,
    ticketsAfter: team.tickets,
    flyoverType: preview.flyoverType,
    bounced: preview.bounced,
    segments: preview.segments,
    preview: {
      ...preview,
      deliveryTicketGain,
      ticketDelta: team.tickets - ticketsBefore,
      ticketsAfter: team.tickets,
    },
  });

  if (team.deliveredCount >= getTeamDeliveredTarget(next)) {
    next.winner = seat;
    next.phase = 'finished';
    events.push({ type: 'finished', winner: seat });
  }
}

export function applyIslandsMove(state: IslandsState, move: LegalMove | { planeId: string; delta: number }): IslandsState;
export function applyIslandsMove(
  state: IslandsState,
  move: LegalMove | { planeId: string; delta: number },
  options: ApplyMoveOptions & { withEvents: true },
): ApplyResult;
export function applyIslandsMove(
  state: IslandsState,
  move: LegalMove | { planeId: string; delta: number },
  options: ApplyMoveOptions = {},
): IslandsState | ApplyResult {
  const seat = options.seat ?? state.currentSeat;
  if (state.phase === 'finished' || state.winner !== null) throw new RuleError('GAME_FINISHED', '对局已结束');
  if (seat !== state.currentSeat) throw new RuleError('NOT_YOUR_TURN', '未轮到该席位行动');
  if (state.phase !== 'awaiting-move' || state.lastRoll === null) {
    throw new RuleError('WRONG_PHASE', '当前阶段不能提交走步');
  }
  if (options.expectedVersion !== undefined && options.expectedVersion !== state.version) {
    throw new RuleError('VERSION_MISMATCH', '快照版本不一致');
  }

  const legal = getLegalMoves(state);
  const matched = legal.find(
    (m) => (m.planeId === move.planeId || m.equivalentPlaneIds.includes(move.planeId as PlaneId)) && m.delta === move.delta,
  );

  if (!matched) {
    throw new RuleError('MOVE_NOT_LEGAL', '该走步不合法或已过期');
  }

  const actualPlaneId = (
    matched.equivalentPlaneIds.includes(move.planeId as PlaneId) ? move.planeId : matched.planeId
  ) as PlaneId;

  const next = cloneIslandsState(state);
  const events: IslandsEvent[] = [];
  applyMoveInPlace(next, matched, actualPlaneId, events);
  const stepEvents = advanceAfterRollResult(next, seat, state.lastRoll);
  events.push(...stepEvents);
  next.version += 1;

  if (options.withEvents) return { state: next, events };
  return next;
}

/**
 * Resolve an air-drop (no legal action) for the current roll.
 * Increments emptyStreak and advances per bonus-roll rules.
 */
export function applyIslandsEmptyRoll(state: IslandsState): IslandsState;
export function applyIslandsEmptyRoll(state: IslandsState, options: ApplyMoveOptions & { withEvents: true }): ApplyResult;
export function applyIslandsEmptyRoll(
  state: IslandsState,
  options: ApplyMoveOptions = {},
): IslandsState | ApplyResult {
  const seat = options.seat ?? state.currentSeat;
  if (state.phase === 'finished' || state.winner !== null) throw new RuleError('GAME_FINISHED', '对局已结束');
  if (seat !== state.currentSeat) throw new RuleError('NOT_YOUR_TURN', '未轮到该席位行动');
  if (options.expectedVersion !== undefined && options.expectedVersion !== state.version) {
    throw new RuleError('VERSION_MISMATCH', '快照版本不一致');
  }
  if (state.phase !== 'awaiting-move' || state.lastRoll === null) {
    throw new RuleError('WRONG_PHASE', '当前不在等待走步阶段');
  }
  if (getLegalMoves(state).length > 0) {
    throw new RuleError('NO_LEGAL_MOVES', '仍有合法行动时不能跳过');
  }

  const next = cloneIslandsState(state);
  const team = next.teams[seat];
  team.emptyStreak += 1;
  const streak = team.emptyStreak;

  const events: IslandsEvent[] = [
    {
      type: 'emptyRoll',
      seat,
      emptyStreak: streak,
      freeTakeoffNext: streak >= 2,
    },
  ];
  const stepEvents = advanceAfterRollResult(next, seat, state.lastRoll);
  events.push(...stepEvents);
  next.version += 1;

  if (options.withEvents) return { state: next, events };
  return next;
}

/**
 * Complete one roll cycle given a determined die roll r:
 * records the roll, then applies AI choice if moves exist, else air-drop skip.
 */
export function stepIslandsWithRoll(state: IslandsState, roll: number, preferFree = false): ApplyResult {
  const rolled = applyIslandsRoll(state, roll, { withEvents: true }) as ApplyResult;
  const events = [...rolled.events];
  let cur = rolled.state;
  const legal = getLegalMoves(cur);
  if (legal.length === 0) {
    const skipped = applyIslandsEmptyRoll(cur, { withEvents: true });
    return { state: skipped.state, events: [...events, ...skipped.events] };
  }
  const chosen = chooseIslandsAiMove(cur, preferFree) ?? (legal[0] as LegalMove);
  const applied = applyIslandsMove(cur, chosen, { withEvents: true });
  return { state: applied.state, events: [...events, ...applied.events] };
}

function aiDeltaRank(delta: number): number {
  if (delta === 0) return 0;
  if (delta === -1) return 1;
  if (delta === 1) return 2;
  return 3;
}

function planeNumberOf(state: IslandsState, planeId: PlaneId): number {
  return state.planes.find((p) => p.id === planeId)?.number ?? 999;
}

/**
 * AI & takeover scoring per docs/06 & docs/02 §5:
 * - Score = delivered*100 + captured*15 + progressGain - ticketCost*3
 * - preferFree = true (托管/超时) filters to ticketCost === 0 first.
 * - Tie-break: delta order [0, -1, 1], then plane number ascending.
 */
export function chooseIslandsAiMove(state: IslandsState, preferFree = false): LegalMove | null {
  const legal = getLegalMoves(state);
  if (legal.length === 0) return null;

  let pool = legal;
  if (preferFree) {
    const free = legal.filter((m) => m.ticketCost === 0);
    if (free.length > 0) pool = free;
  }

  const sorted = [...pool].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const da = aiDeltaRank(a.delta) - aiDeltaRank(b.delta);
    if (da !== 0) return da;
    return planeNumberOf(state, a.planeId) - planeNumberOf(state, b.planeId);
  });
  return sorted[0] ?? null;
}

export { seatIndex };

/** Common aliases for consumers (server / local practice UI). */
export const createInitialIslandsState = createIslandsGame;
export const isIslandsLegalMove = (state: IslandsState, planeId: string, delta: number): boolean =>
  getLegalMoves(state).some((m) => m.equivalentPlaneIds.includes(planeId as PlaneId) && m.delta === delta);

export function applyIslandsMoveWithEvents(
  state: IslandsState,
  move: LegalMove | { planeId: string; delta: number },
  options: Omit<ApplyMoveOptions, 'withEvents'> = {},
): ApplyResult {
  return applyIslandsMove(state, move, { ...options, withEvents: true });
}

export function applyIslandsEmptyRollWithEvents(
  state: IslandsState,
  options: Omit<ApplyMoveOptions, 'withEvents'> = {},
): ApplyResult {
  return applyIslandsEmptyRoll(state, { ...options, withEvents: true });
}
