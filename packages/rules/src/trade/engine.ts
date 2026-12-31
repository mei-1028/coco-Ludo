import type { Rng, Seat } from '../types.js';
import { SEATS } from '../types.js';
import {
  AIRPORT_FEE,
  AIRPORT_TOTAL_COST,
  CONTRACT_INCOME,
  DUEL_ORDER_INCOME,
  FORCED_SELL_RATE_DEN,
  FORCED_SELL_RATE_NUM,
  getTradeCell,
  JUMP_CARGO_INCOME,
  LAP_DISTANCE,
  LAP_INCOME,
  MAX_PROPERTY_LEVEL,
  RENT_CHAIN_BONUS,
  RENT_CHAIN_MIN_COUNT,
  RENT_PER_LEVEL,
  RESTRUCTURE_CASH,
  START_CELL_BY_SEAT,
  TRADE_BOARD,
  TRADE_INITIAL_CASH,
  TRADE_MAX_ROUNDS,
  TRADE_RULES_VERSION,
  TRADE_TARGET_NET_WORTH,
  UPGRADE_COST,
  type TradeIndustry,
} from './board.js';
import type {
  LedgerEntryType,
  TradeDuelRecord,
  TradeLandingChoice,
  TradeLedgerEntry,
  TradeOwnership,
  TradePlayerState,
  TradeRoute,
  TradeState,
} from './types.js';
import { nextLcgState } from '../rng.js';

export const MAX_PROCESSED_REQUEST_IDS = 512;

export interface TradeActionOptions {
  expectedVersion?: number;
  requestId?: string;
  rng?: Rng;
  seat?: Seat;
}

export class TradeRuleError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'TradeRuleError';
    this.code = code;
  }
}

export function createTradeGame(
  options: {
    gameId?: string;
    startSeat?: Seat;
    activeSeats?: Seat[];
    seed?: number;
    targetNetWorth?: number;
    maxRounds?: number;
    playerInitialCash?: number;
  } = {},
): TradeState {
  const activeSeats = options.activeSeats ? [...options.activeSeats] : ['A', 'B', 'C', 'D'] as Seat[];
  if (activeSeats.length < 1) throw new Error('At least one seat required');

  // Order activeSeats circularly starting from startSeat (default first active seat).
  const startSeat = options.startSeat && activeSeats.includes(options.startSeat) ? options.startSeat : activeSeats[0]!;
  const orderedSeats: Seat[] = [];
  const canonical = SEATS.filter((s) => activeSeats.includes(s));
  const startIdx = canonical.indexOf(startSeat);
  for (let i = 0; i < canonical.length; i++) {
    orderedSeats.push(canonical[(startIdx + i) % canonical.length] as Seat);
  }

  const players = {} as Record<Seat, TradePlayerState>;
  const initialCash = options.playerInitialCash ?? TRADE_INITIAL_CASH;
  for (const s of SEATS) {
    const seatStart = START_CELL_BY_SEAT[s];
    players[s] = {
      seat: s,
      cash: activeSeats.includes(s) ? initialCash : initialCash,
      position: seatStart,
      diceDistance: 0,
      diceRemainder: 0,
      totalDiceDistance: 0,
      lapIncomeCount: 0,
      restructures: 0,
      duelWins: 0,
    };
  }

  const seed = (options.seed ?? 1) >>> 0;
  const state: TradeState = {
    rulesVersion: TRADE_RULES_VERSION,
    gameId: options.gameId ?? 'trade-local',
    version: 1,
    round: 1,
    maxRounds: options.maxRounds ?? TRADE_MAX_ROUNDS,
    targetNetWorth: options.targetNetWorth ?? TRADE_TARGET_NET_WORTH,
    rngSeed: seed,
    rngState: seed === 0 ? 1 : seed,
    processedRequestIds: [],
    activeSeats: orderedSeats,
    currentSeat: orderedSeats[0] as Seat,
    phase: 'roll',
    players,
    ownership: {},
    lastDice: null,
    lastLandingCell: null,
    pendingDecisionKind: null,
    pendingDuelOpponent: null,
    pendingDuelCell: null,
    pendingDuelHint: null,
    actedSeatsInRound: [],
    upgradeUsedThisTurn: false,
    duelHistory: [],
    ledger: [],
    ledgerSeq: 0,
    winner: null,
    rankings: [],
    finalNetWorth: {},
    stats: {
      lapIncomes: 0,
      airportTransfers: 0,
      jumps: 0,
      jumpSnatches: 0,
      jumpCargo: 0,
      landPurchases: 0,
      upgrades: 0,
      levelThreeUpgrades: 0,
      duels: 0,
      forcedSells: 0,
      restructures: 0,
    },
  };
  return state;
}

export const startTradeGame = createTradeGame;
export const createInitialTradeState = createTradeGame;

export function cloneTradeState(state: TradeState): TradeState {
  const players = {} as Record<Seat, TradePlayerState>;
  for (const s of SEATS) players[s] = { ...state.players[s] };
  const ownership: Record<string, TradeOwnership> = {};
  for (const k of Object.keys(state.ownership)) {
    const o = state.ownership[k];
    if (o) ownership[k] = { ...o };
  }
  return {
    ...state,
    activeSeats: [...state.activeSeats],
    processedRequestIds: [...state.processedRequestIds],
    players,
    ownership,
    lastDice: state.lastDice ? [state.lastDice[0], state.lastDice[1]] : null,
    actedSeatsInRound: [...state.actedSeatsInRound],
    duelHistory: state.duelHistory.map((d) => ({ ...d })),
    ledger: state.ledger.map((l) => ({ ...l })),
    finalNetWorth: { ...state.finalNetWorth },
    rankings: [...state.rankings],
    stats: { ...state.stats },
  };
}

/** Get next pseudo-random in [0,1) from state LCG (pure: mutates draft rngState) or injected rng. */
export function drawRandom(draft: TradeState, rng?: Rng): number {
  if (rng) return rng();
  const next = nextLcgState(draft.rngState);
  draft.rngState = next === 0 ? 1 : next;
  return draft.rngState / 4294967296;
}

export function getOwnedCells(state: TradeState, seat: Seat): number[] {
  const out: number[] = [];
  for (const key of Object.keys(state.ownership)) {
    const o = state.ownership[key];
    if (o && o.owner === seat) out.push(Number(key));
  }
  return out.sort((a, b) => a - b);
}

export function countOwnedIndustry(state: TradeState, seat: Seat, industry: TradeIndustry): number {
  let n = 0;
  for (const key of Object.keys(state.ownership)) {
    const o = state.ownership[key];
    if (!o || o.owner !== seat) continue;
    if (getTradeCell(Number(key)).industry === industry) n += 1;
  }
  return n;
}

/** Clockwise offset of cellIndex relative to seat's own start cell (0..31). */
export function seatRelativeOffset(seat: Seat, cellIndex: number): number {
  return (cellIndex - START_CELL_BY_SEAT[seat] + 32) % 32;
}

export function computeRent(state: TradeState, cellIndex: number): number {
  const cell = getTradeCell(cellIndex);
  if (cell.kind !== 'property' || !cell.industry) return 0;
  const o = state.ownership[String(cellIndex)];
  if (!o) return 0;
  const chainCount = countOwnedIndustry(state, o.owner, cell.industry);
  const chainBonus = chainCount >= RENT_CHAIN_MIN_COUNT ? RENT_CHAIN_BONUS : 0;
  return Math.round(cell.price * 0.2) + o.level * RENT_PER_LEVEL + chainBonus;
}

/** Net worth = cash + sum of paidCost of owned deeds (in thousand-yuan). */
export function netWorth(state: TradeState, seat: Seat): number {
  let total = state.players[seat].cash;
  for (const key of Object.keys(state.ownership)) {
    const o = state.ownership[key];
    if (o && o.owner === seat) total += o.paidCost;
  }
  return total;
}

/** Opponents on cell in turn order (starting after currentSeat), excluding currentSeat. */
export function opponentsOnCellInTurnOrder(state: TradeState, cellIndex: number): Seat[] {
  const out: Seat[] = [];
  const n = state.activeSeats.length;
  const curIdx = state.activeSeats.indexOf(state.currentSeat);
  for (let step = 1; step < n; step++) {
    const s = state.activeSeats[(curIdx + step) % n] as Seat;
    if (state.players[s].position === cellIndex) out.push(s);
  }
  return out;
}

/** Recent public duel choices involving a seat (up to `limit`, newest last). */
export function getRecentDuelsForSeat(state: TradeState, seat: Seat, limit = 3): TradeDuelRecord[] {
  const filtered = state.duelHistory.filter((d) => d.visitor === seat || d.defender === seat);
  return filtered.slice(Math.max(0, filtered.length - limit));
}

export function getOpponentRecentDuels(state: TradeState, opponent: Seat, limit = 3): TradeDuelRecord[] {
  const filtered = state.duelHistory.filter((d) => d.visitor === opponent || d.defender === opponent);
  return filtered.slice(Math.max(0, filtered.length - limit));
}

/** Public hint for AI duel preference based on own start offset parity. */
export function computeDuelHint(seat: Seat, position: number): TradeRoute {
  const offset = seatRelativeOffset(seat, position);
  return offset % 2 === 1 ? 'passenger' : 'cargo';
}

function appendLedger(
  draft: TradeState,
  seat: Seat,
  type: LedgerEntryType,
  amount: number,
  detail?: string,
): void {
  draft.ledgerSeq += 1;
  const entry: TradeLedgerEntry = {
    seq: draft.ledgerSeq,
    round: draft.round,
    seat,
    type,
    amount,
    cashAfter: draft.players[seat].cash,
    netWorthAfter: netWorth(draft, seat),
    ...(detail ? { detail } : {}),
  };
  draft.ledger.push(entry);
}

function checkPreconditions(draft: TradeState, expectedPhase: TradeState['phase'], options: TradeActionOptions): boolean {
  if (options.expectedVersion !== undefined && options.expectedVersion !== draft.version) {
    throw new TradeRuleError('VERSION_MISMATCH', '版本号不一致');
  }
  if (options.requestId && draft.processedRequestIds.includes(options.requestId)) {
    return false;
  }
  if (options.seat !== undefined && options.seat !== draft.currentSeat) {
    // Note: forced sell / duel choices always belong to currentSeat turn flow.
    throw new TradeRuleError('NOT_YOUR_TURN', '未轮到该席位');
  }
  if (draft.phase !== expectedPhase) {
    throw new TradeRuleError('WRONG_PHASE', `当前阶段 ${draft.phase} 不能执行该操作（期望 ${expectedPhase}）`);
  }
  return true;
}

function commitRequest(draft: TradeState, options: TradeActionOptions): void {
  if (options.requestId) {
    draft.processedRequestIds.push(options.requestId);
    if (draft.processedRequestIds.length > MAX_PROCESSED_REQUEST_IDS) {
      draft.processedRequestIds.splice(0, draft.processedRequestIds.length - MAX_PROCESSED_REQUEST_IDS);
    }
  }
  draft.version += 1;
}

function ownsAnyProperty(draft: TradeState, seat: Seat): boolean {
  return getOwnedCells(draft, seat).length > 0;
}

function performRestructureIfNeeded(draft: TradeState, seat: Seat): void {
  const p = draft.players[seat];
  if (p.cash < 0 && !ownsAnyProperty(draft, seat)) {
    const bankGrant = RESTRUCTURE_CASH - p.cash;
    p.cash = RESTRUCTURE_CASH;
    p.restructures += 1;
    draft.stats.restructures += 1;
    appendLedger(draft, seat, 'restructure-bank', bankGrant, `破产重组：银行补 ${bankGrant}，现金重置为 ${RESTRUCTURE_CASH}`);
  }
}

/** Transition once landing/duel steps are resolved (before upgrade phase). */
function advanceAfterLanding(draft: TradeState): void {
  draft.pendingDecisionKind = null;
  if (draft.pendingDuelOpponent !== null) {
    draft.phase = 'duel';
  } else {
    draft.phase = 'upgrade';
    draft.upgradeUsedThisTurn = false;
  }
}

/**
 * Roll two dice, move, settle lap income (every full 32 raw dice sum), then land on natural cell.
 * Doubles do NOT grant an extra roll (doc 07 §1: 双骰同点不加投).
 */
export function rollTradeDice(state: TradeState, d1: number, d2: number, options: TradeActionOptions = {}): TradeState {
  const draft = cloneTradeState(state);
  if (!checkPreconditions(draft, 'roll', options)) return state;
  if (!Number.isInteger(d1) || d1 < 1 || d1 > 6 || !Number.isInteger(d2) || d2 < 1 || d2 > 6) {
    throw new TradeRuleError('ILLEGAL_ROLL', '骰点必须为 1..6 的整数');
  }

  const seat = draft.currentSeat;
  const p = draft.players[seat];
  const sum = d1 + d2;
  p.position = (p.position + sum) % 32;
  p.totalDiceDistance += sum;
  p.diceDistance += sum;
  while (p.diceDistance >= LAP_DISTANCE) {
    p.diceDistance -= LAP_DISTANCE;
    p.lapIncomeCount += 1;
    p.cash += LAP_INCOME;
    draft.stats.lapIncomes += 1;
    appendLedger(draft, seat, 'lap-income', LAP_INCOME, `满圈收入 +${LAP_INCOME}`);
  }
  p.diceRemainder = p.diceDistance;

  draft.lastDice = [d1, d2];
  draft.lastLandingCell = p.position;
  draft.pendingDuelOpponent = null;
  draft.pendingDuelCell = null;
  draft.pendingDuelHint = null;
  draft.pendingDecisionKind = null;
  draft.upgradeUsedThisTurn = false;

  const cell = getTradeCell(p.position);

  if (cell.kind === 'start' || cell.kind === 'apron') {
    draft.phase = 'upgrade';
  } else if (cell.kind === 'contract') {
    p.cash += CONTRACT_INCOME;
    appendLedger(draft, seat, 'contract-income', CONTRACT_INCOME, '邮运合同收入');
    draft.phase = 'upgrade';
  } else if (cell.kind === 'airport') {
    const target = cell.airportTarget as number;
    const targetVacant = !draft.ownership[String(target)];
    if (targetVacant && p.cash >= AIRPORT_TOTAL_COST) {
      draft.phase = 'landing_decision';
      draft.pendingDecisionKind = 'buy-airport';
    } else {
      draft.phase = 'upgrade';
    }
  } else if (cell.kind === 'property') {
    const opponents = opponentsOnCellInTurnOrder(draft, p.position);
    draft.pendingDuelOpponent = opponents.length > 0 ? (opponents[0] as Seat) : null;
    draft.pendingDuelCell = p.position;
    const own = draft.ownership[String(p.position)];
    if (!own) {
      if (p.cash >= cell.price) {
        draft.phase = 'landing_decision';
        draft.pendingDecisionKind = 'buy-property';
      } else {
        advanceAfterLanding(draft);
      }
    } else if (own.owner === seat) {
      const chainCount = cell.industry ? countOwnedIndustry(draft, seat, cell.industry) : 0;
      if (chainCount >= 2) {
        draft.phase = 'landing_decision';
        draft.pendingDecisionKind = 'jump-chain';
      } else {
        advanceAfterLanding(draft);
      }
    } else {
      // Enemy property: rent paid in full to owner first.
      const rent = computeRent(draft, p.position);
      p.cash -= rent;
      draft.players[own.owner].cash += rent;
      appendLedger(draft, seat, 'rent-paid', -rent, `付给 ${own.owner} 租金`);
      appendLedger(draft, own.owner, 'rent-received', rent, `向 ${seat} 收租`);
      if (p.cash < 0) {
        if (ownsAnyProperty(draft, seat)) {
          draft.phase = 'forced_sell';
        } else {
          performRestructureIfNeeded(draft, seat);
          advanceAfterLanding(draft);
        }
      } else {
        advanceAfterLanding(draft);
      }
    }
  }

  commitRequest(draft, options);
  return draft;
}

export function canTradeSnatch(state: TradeState, seat: Seat, fromCellIndex: number): { ok: boolean; target: number; price: number } {
  const target = ((fromCellIndex + 8) % 32 + 32) % 32;
  const cell = getTradeCell(target);
  const vacant = !state.ownership[String(target)] && cell.kind === 'property';
  return { ok: vacant, target, price: cell.price };
}

/** Resolve landing decision: buy/pass property, airport-buy/stay, jump-chain stay/cargo/snatch. */
export function applyTradeLandingChoice(
  state: TradeState,
  choice: TradeLandingChoice | 'buy' | 'pass' | 'stay' | 'cargo' | 'snatch' | 'airport-buy',
  options: TradeActionOptions = {},
): TradeState {
  const draft = cloneTradeState(state);
  if (!checkPreconditions(draft, 'landing_decision', options)) return state;
  const seat = draft.currentSeat;
  const p = draft.players[seat];
  const kind = draft.pendingDecisionKind;
  if (!kind) throw new TradeRuleError('INVALID_DECISION', '当前没有待决的落点选择');

  const landCellIndex = draft.lastLandingCell as number;
  const landCell = getTradeCell(landCellIndex);

  if (kind === 'buy-property') {
    if (choice === 'buy') {
      if (draft.ownership[String(landCellIndex)]) throw new TradeRuleError('CELL_OWNED', '该地块已有主');
      if (p.cash < landCell.price) throw new TradeRuleError('INSUFFICIENT_CASH', '现金不足买地');
      p.cash -= landCell.price;
      draft.ownership[String(landCellIndex)] = { owner: seat, level: 0, paidCost: landCell.price };
      draft.stats.landPurchases += 1;
      appendLedger(draft, seat, 'buy-land', -landCell.price, `购入地产 ${landCell.code}`);
    } else if (choice !== 'pass') {
      throw new TradeRuleError('INVALID_DECISION', '空地选择只能是 buy 或 pass');
    }
    advanceAfterLanding(draft);
  } else if (kind === 'buy-airport') {
    if (choice === 'airport-buy' || choice === 'buy') {
      const target = landCell.airportTarget as number;
      if (draft.ownership[String(target)]) throw new TradeRuleError('CELL_OWNED', '目标旅游站已售出');
      if (p.cash < AIRPORT_TOTAL_COST) throw new TradeRuleError('INSUFFICIENT_CASH', '现金不足以支付机场费+地价');
      const targetPrice = getTradeCell(target).price;
      p.cash -= AIRPORT_FEE;
      appendLedger(draft, seat, 'airport-fee', -AIRPORT_FEE, '机场航线费');
      p.cash -= targetPrice;
      appendLedger(draft, seat, 'airport-land', -targetPrice, `机场飞购旅游站 ${target}`);
      draft.ownership[String(target)] = { owner: seat, level: 0, paidCost: targetPrice };
      p.position = target;
      draft.stats.airportTransfers += 1;
      draft.stats.landPurchases += 1;
    } else if (choice !== 'stay' && choice !== 'pass') {
      throw new TradeRuleError('INVALID_DECISION', '机场选择只能是 airport-buy/stay');
    }
    advanceAfterLanding(draft);
  } else if (kind === 'jump-chain') {
    if (choice === 'stay') {
      // stay on current own property
    } else if (choice === 'cargo') {
      const target = (landCellIndex + 8) % 32;
      p.position = target;
      p.cash += JUMP_CARGO_INCOME;
      draft.stats.jumps += 1;
      draft.stats.jumpCargo += 1;
      appendLedger(draft, seat, 'jump-cargo', JUMP_CARGO_INCOME, `跳航运货至 ${target}，领分红`);
    } else if (choice === 'snatch') {
      const target = (landCellIndex + 8) % 32;
      const targetCell = getTradeCell(target);
      if (draft.ownership[String(target)]) throw new TradeRuleError('CELL_OWNED', '跳航目标已有主，无法抢购');
      if (targetCell.kind !== 'property') throw new TradeRuleError('INVALID_DECISION', '跳航目标不是地产');
      if (p.cash < targetCell.price) throw new TradeRuleError('INSUFFICIENT_CASH', '现金不足抢购');
      p.cash -= targetCell.price;
      draft.ownership[String(target)] = { owner: seat, level: 0, paidCost: targetCell.price };
      p.position = target;
      draft.stats.jumps += 1;
      draft.stats.jumpSnatches += 1;
      draft.stats.landPurchases += 1;
      appendLedger(draft, seat, 'jump-snatch', -targetCell.price, `跳航抢购至 ${target}（放弃分红）`);
    } else {
      throw new TradeRuleError('INVALID_DECISION', '跳航选择只能是 stay/cargo/snatch');
    }
    // Original cell duel still happens even after jumping away (doc 07 §3.4).
    advanceAfterLanding(draft);
  }

  commitRequest(draft, options);
  return draft;
}

export const resolveTradeLanding = applyTradeLandingChoice;

/** Sell one owned deed back to bank for 80% of paidCost, clearing level & recompute chain. */
export function applyTradeForcedSell(
  state: TradeState,
  cellIndex: number,
  options: TradeActionOptions = {},
): TradeState {
  const draft = cloneTradeState(state);
  if (!checkPreconditions(draft, 'forced_sell', options)) return state;
  const seat = draft.currentSeat;
  const key = String(cellIndex);
  const own = draft.ownership[key];
  if (!own || own.owner !== seat) {
    throw new TradeRuleError('NOT_OWNER', '只能强卖本人名下地产');
  }
  const sellValue = Math.floor((own.paidCost * FORCED_SELL_RATE_NUM) / FORCED_SELL_RATE_DEN);
  delete draft.ownership[key];
  draft.players[seat].cash += sellValue;
  draft.stats.forcedSells += 1;
  appendLedger(draft, seat, 'forced-sell', sellValue, `强卖 ${cellIndex}（实付 ${own.paidCost} 的八折）`);

  if (draft.players[seat].cash < 0) {
    if (ownsAnyProperty(draft, seat)) {
      draft.phase = 'forced_sell';
    } else {
      performRestructureIfNeeded(draft, seat);
      advanceAfterLanding(draft);
    }
  } else {
    advanceAfterLanding(draft);
  }

  commitRequest(draft, options);
  return draft;
}

/**
 * Resolve simultaneous duel: defender guesses visitor's route.
 * If defenderChoice === visitorChoice -> defender wins bank order (10), else visitor wins (10).
 * Only bank pays the reward; no second fee or suspension.
 */
export function resolveTradeDuel(
  state: TradeState,
  visitorChoice: TradeRoute,
  defenderChoice: TradeRoute,
  options: TradeActionOptions = {},
): TradeState {
  const draft = cloneTradeState(state);
  if (!checkPreconditions(draft, 'duel', options)) return state;
  if (visitorChoice !== 'passenger' && visitorChoice !== 'cargo') {
    throw new TradeRuleError('INVALID_CHOICE', '来客路线必须为 passenger 或 cargo');
  }
  if (defenderChoice !== 'passenger' && defenderChoice !== 'cargo') {
    throw new TradeRuleError('INVALID_CHOICE', '驻守方选择必须为 passenger 或 cargo');
  }
  const visitor = draft.currentSeat;
  const defender = draft.pendingDuelOpponent;
  if (!defender) throw new TradeRuleError('NO_DUEL', '当前没有争单对手');

  let winnerSeat: Seat;
  if (defenderChoice === visitorChoice) {
    winnerSeat = defender;
    draft.players[defender].cash += DUEL_ORDER_INCOME;
    draft.players[defender].duelWins += 1;
    draft.stats.duels += 1;
    appendLedger(draft, defender, 'duel-order', DUEL_ORDER_INCOME, `驻守方猜中 (${defenderChoice})，获订单`);
  } else {
    winnerSeat = visitor;
    draft.players[visitor].cash += DUEL_ORDER_INCOME;
    draft.players[visitor].duelWins += 1;
    draft.stats.duels += 1;
    appendLedger(draft, visitor, 'duel-order', DUEL_ORDER_INCOME, `来客路线未被猜中 (${visitorChoice})，获订单`);
  }

  draft.duelHistory.push({
    round: draft.round,
    cellIndex: draft.pendingDuelCell ?? state.players[visitor].position,
    visitor,
    defender,
    visitorChoice,
    defenderChoice,
    winner: winnerSeat === visitor ? 'visitor' : 'defender',
    reward: DUEL_ORDER_INCOME,
  });

  draft.pendingDuelOpponent = null;
  draft.pendingDuelCell = null;
  draft.pendingDuelHint = null;
  draft.phase = 'upgrade';
  draft.upgradeUsedThisTurn = false;

  commitRequest(draft, options);
  return draft;
}

function pickTiedWinnerByLot(draft: TradeState, tiedSeats: Seat[], rng?: Rng): Seat {
  const ordered = SEATS.filter((s) => tiedSeats.includes(s));
  const u = drawRandom(draft, rng);
  if (ordered.length === 1) return ordered[0] as Seat;
  const idx = Math.min(ordered.length - 1, Math.floor(u * ordered.length));
  return ordered[idx] as Seat;
}

function checkRoundEndWin(draft: TradeState, rng?: Rng): boolean {
  const worths: Partial<Record<Seat, number>> = {};
  let best = -Infinity;
  for (const s of draft.activeSeats) {
    const w = netWorth(draft, s);
    worths[s] = w;
    if (w > best) best = w;
  }
  draft.finalNetWorth = worths;

  const canEarlyWin = draft.round <= 23 && draft.round < draft.maxRounds;
  const earlyWinTriggered = canEarlyWin && best >= draft.targetNetWorth;
  const finalRoundTriggered = draft.round >= draft.maxRounds;

  if (!earlyWinTriggered && !finalRoundTriggered) return false;

  const tiedTop = draft.activeSeats.filter((s) => worths[s] === best);
  const winner = pickTiedWinnerByLot(draft, tiedTop, rng);

  // Rankings sorted by net worth desc; ties broken by seat canonical order with winner first among ties.
  const rankings = [...draft.activeSeats].sort((a, b) => {
    const wa = worths[a] ?? 0;
    const wb = worths[b] ?? 0;
    if (wb !== wa) return wb - wa;
    if (a === winner) return -1;
    if (b === winner) return 1;
    return SEATS.indexOf(a) - SEATS.indexOf(b);
  });

  draft.phase = 'finished';
  draft.winner = winner;
  draft.rankings = rankings;
  draft.pendingDecisionKind = null;
  draft.pendingDuelOpponent = null;
  draft.pendingDuelHint = null;
  return true;
}

function finishSeatTurn(draft: TradeState, rng?: Rng): void {
  if (!draft.actedSeatsInRound.includes(draft.currentSeat)) {
    draft.actedSeatsInRound.push(draft.currentSeat);
  }
  draft.pendingDecisionKind = null;
  draft.pendingDuelOpponent = null;
  draft.pendingDuelCell = null;
  draft.pendingDuelHint = null;
  draft.upgradeUsedThisTurn = false;

  if (draft.actedSeatsInRound.length >= draft.activeSeats.length) {
    // Round end: check win (same round multi-cross resolved uniformly here).
    if (checkRoundEndWin(draft, rng)) return;
    draft.round += 1;
    draft.actedSeatsInRound = [];
    draft.currentSeat = draft.activeSeats[0] as Seat;
    draft.phase = 'roll';
  } else {
    const idx = draft.activeSeats.indexOf(draft.currentSeat);
    draft.currentSeat = draft.activeSeats[(idx + 1) % draft.activeSeats.length] as Seat;
    draft.phase = 'roll';
  }
}

/** Remote upgrade up to once per turn on any owned deed with level < 3 for 10 (1万), or null to pass. */
export function applyTradeUpgrade(
  state: TradeState,
  cellIndex: number | null,
  options: TradeActionOptions = {},
): TradeState {
  const draft = cloneTradeState(state);
  if (!checkPreconditions(draft, 'upgrade', options)) return state;
  const seat = draft.currentSeat;

  if (cellIndex !== null) {
    if (draft.upgradeUsedThisTurn) throw new TradeRuleError('UPGRADE_LIMIT', '每回合最多升级一次');
    const own = draft.ownership[String(cellIndex)];
    if (!own || own.owner !== seat) throw new TradeRuleError('NOT_OWNER', '只能扩建本人名下地产');
    if (getTradeCell(cellIndex).kind !== 'property') throw new TradeRuleError('NOT_PROPERTY', '非地产格不能扩建');
    if (own.level >= MAX_PROPERTY_LEVEL) throw new TradeRuleError('MAX_LEVEL', '该地块已满级 L3');
    if (draft.players[seat].cash < UPGRADE_COST) throw new TradeRuleError('INSUFFICIENT_CASH', '现金不足扩建');

    draft.players[seat].cash -= UPGRADE_COST;
    own.level += 1;
    own.paidCost += UPGRADE_COST;
    draft.upgradeUsedThisTurn = true;
    draft.stats.upgrades += 1;
    if (own.level === MAX_PROPERTY_LEVEL) draft.stats.levelThreeUpgrades += 1;
    appendLedger(draft, seat, 'upgrade', -UPGRADE_COST, `扩建至 L${own.level}`);
  }

  finishSeatTurn(draft, options.rng);
  commitRequest(draft, options);
  return draft;
}
