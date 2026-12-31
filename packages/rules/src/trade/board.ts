import type { Coord, Seat } from '../types.js';

export const TRADE_RULES_VERSION = 'trade-2' as const;

export type TradeCellKind = 'start' | 'property' | 'airport' | 'contract' | 'apron';

export type TradeIndustry = 'maintenance' | 'cargo' | 'finance' | 'tourism';

export const INDUSTRY_LABELS: Record<TradeIndustry, string> = {
  maintenance: '机务',
  cargo: '货运',
  finance: '金融',
  tourism: '旅游',
};

export interface TradeCell {
  /** 0..31 */
  index: number;
  /** '00'..'31' */
  code: string;
  x: number;
  y: number;
  kind: TradeCellKind;
  /** Starting seat for start cells (A at 0, B at 8, C at 16, D at 24). */
  startSeat?: Seat;
  /** Industry for property cells. */
  industry?: TradeIndustry;
  /** Land price in integer thousand-yuan (30 | 40 | 50 | 60), 0 for non-property. */
  price: number;
  /** Jump target cell index for property cells ((index + 8) % 32). */
  jumpTarget?: number;
  /** Airport destination (tourism station) for airport cells: 6, 14, 22, 30. */
  airportTarget?: number;
  /** Natural landing income from bank in thousand-yuan (10 for contract, else 0). */
  naturalIncome: number;
}

const CELLS_SPEC: Array<{
  kind: TradeCellKind;
  industry?: TradeIndustry;
  price: number;
  naturalIncome?: number;
}> = [
  { kind: 'start', price: 0 }, // 0
  { kind: 'property', industry: 'maintenance', price: 30 }, // 1
  { kind: 'property', industry: 'cargo', price: 40 }, // 2
  { kind: 'airport', price: 0 }, // 3
  { kind: 'property', industry: 'finance', price: 50 }, // 4
  { kind: 'contract', price: 0, naturalIncome: 10 }, // 5
  { kind: 'property', industry: 'tourism', price: 60 }, // 6
  { kind: 'apron', price: 0 }, // 7
  { kind: 'start', price: 0 }, // 8
  { kind: 'property', industry: 'maintenance', price: 30 }, // 9
  { kind: 'property', industry: 'cargo', price: 40 }, // 10
  { kind: 'airport', price: 0 }, // 11
  { kind: 'property', industry: 'finance', price: 50 }, // 12
  { kind: 'contract', price: 0, naturalIncome: 10 }, // 13
  { kind: 'property', industry: 'tourism', price: 60 }, // 14
  { kind: 'apron', price: 0 }, // 15
  { kind: 'start', price: 0 }, // 16
  { kind: 'property', industry: 'maintenance', price: 30 }, // 17
  { kind: 'property', industry: 'cargo', price: 40 }, // 18
  { kind: 'airport', price: 0 }, // 19
  { kind: 'property', industry: 'finance', price: 50 }, // 20
  { kind: 'contract', price: 0, naturalIncome: 10 }, // 21
  { kind: 'property', industry: 'tourism', price: 60 }, // 22
  { kind: 'apron', price: 0 }, // 23
  { kind: 'start', price: 0 }, // 24
  { kind: 'property', industry: 'maintenance', price: 30 }, // 25
  { kind: 'property', industry: 'cargo', price: 40 }, // 26
  { kind: 'airport', price: 0 }, // 27
  { kind: 'property', industry: 'finance', price: 50 }, // 28
  { kind: 'contract', price: 0, naturalIncome: 10 }, // 29
  { kind: 'property', industry: 'tourism', price: 60 }, // 30
  { kind: 'apron', price: 0 }, // 31
];

export const START_CELL_BY_SEAT: Record<Seat, number> = { A: 0, B: 8, C: 16, D: 24 };

const AIRPORT_TARGETS: Record<number, number> = { 3: 6, 11: 14, 19: 22, 27: 30 };

function ringCoord(index: number): Coord {
  // 9x9 outer ring clockwise: 0=(0,0), 8=(8,0), 16=(8,8), 24=(0,8)
  if (index <= 8) return { x: index, y: 0 };
  if (index <= 16) return { x: 8, y: index - 8 };
  if (index <= 24) return { x: 8 - (index - 16), y: 8 };
  return { x: 0, y: 8 - (index - 24) };
}

/** Full 32-cell board, strictly matching docs/空港商会-棋盘配置.csv. */
export const TRADE_BOARD: readonly TradeCell[] = CELLS_SPEC.map((spec, index) => {
  const c = ringCoord(index);
  const startSeat = index === 0 ? 'A' : index === 8 ? 'B' : index === 16 ? 'C' : index === 24 ? 'D' : undefined;
  return {
    index,
    code: String(index).padStart(2, '0'),
    x: c.x,
    y: c.y,
    kind: spec.kind,
    ...(startSeat ? { startSeat } : {}),
    ...(spec.industry ? { industry: spec.industry } : {}),
    price: spec.price,
    ...(spec.kind === 'property' ? { jumpTarget: (index + 8) % 32 } : {}),
    ...(spec.kind === 'airport' ? { airportTarget: AIRPORT_TARGETS[index] } : {}),
    naturalIncome: spec.naturalIncome ?? 0,
  };
});

export function getTradeCell(index: number): TradeCell {
  if (!Number.isInteger(index) || index < 0 || index >= 32) {
    throw new Error(`Invalid trade cell index: ${index}`);
  }
  return TRADE_BOARD[index] as TradeCell;
}

/** Airport fee 0.5万 = 5千元; tourism land price 60千元 -> total 65千元. */
export const AIRPORT_FEE = 5;
export const AIRPORT_TOTAL_COST = 65;
export const AIRPORT_BUY_TOTAL_COST = AIRPORT_TOTAL_COST;

/** Economy constants in integer thousand-yuan (千元). */
export const TRADE_INITIAL_CASH = 180; // 18万
export const TRADE_TARGET_NET_WORTH = 600; // 60万
export const TRADE_MAX_ROUNDS = 24; // 24 rounds (rounds 1..23 early-win, round 24 unconditional)
export const TRADE_EARLY_WIN_LAST_ROUND = 23;
export const LAP_DISTANCE = 32;
export const LAP_INCOME = 65; // 6.5万
export const CONTRACT_INCOME = 10; // 1万
export const JUMP_CARGO_INCOME = 12; // 1.2万
export const UPGRADE_COST = 10; // 1万
export const MAX_PROPERTY_LEVEL = 3;
export const DUEL_ORDER_INCOME = 10; // 1万
export const FORCED_SELL_RATE_NUM = 8; // 80% = 8/10
export const FORCED_SELL_RATE_DEN = 10;
export const RESTRUCTURE_CASH = 30; // reset cash to 3万
export const AI_RESERVE_CASH = 25; // 2.5万 reserve for buy/snatch/airport
export const AI_UPGRADE_MIN_CASH = 45; // 4.5万
export const AI_UPGRADE_LAST_ROUND = 21;

export const RENT_CHAIN_MIN_COUNT = 2;
export const RENT_CHAIN_BONUS = 4; // 0.4万
export const RENT_PER_LEVEL = 6; // 0.6万

/** Format integer thousand-yuan amount as Chinese 万 string: 180 -> "18万", 12 -> "1.2万", 5 -> "0.5万". */
export function formatWan(amountInQian: number): string {
  if (!Number.isFinite(amountInQian)) throw new Error(`Invalid amount: ${amountInQian}`);
  const neg = amountInQian < 0;
  const abs = Math.abs(amountInQian);
  // Convert to tenths of 万 (1万 = 10千元), or hundredths for non-multiples of 5.
  const wanTimes10 = abs / 10;
  let str: string;
  if (Number.isInteger(wanTimes10)) {
    str = `${wanTimes10}`;
  } else {
    const rounded = Math.round(wanTimes10 * 100) / 100;
    str = `${rounded}`;
  }
  return `${neg ? '-' : ''}${str}万`;
}
