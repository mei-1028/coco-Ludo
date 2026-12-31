import { describe, expect, it } from 'vitest';
import {
  absoluteGrid,
  applyIslandsEmptyRoll,
  applyIslandsMove,
  applyIslandsRoll,
  APRON_COORDS,
  chooseIslandsAiMove,
  computeMovePreview,
  coordForProgress,
  createIslandsGame,
  CENTER_POST_OFFICE,
  deserializeIslandsSnapshot,
  enabledSeatsForCount,
  FORCED_TICKET_PROMPT,
  getActiveSafeGrids,
  getLegalMoves,
  HOME_LANE_COORDS,
  ISLANDS_RULES_VERSION,
  nextSeatInOrder,
  OUTER_RING_COORDS,
  rotate90,
  serializeIslandsSnapshot,
  STOP_AT_ENTRY_TEXT,
  type IslandsState,
  type PlaneId,
  type Seat,
} from '../src/index.js';

function setPlane(state: IslandsState, id: string, progress: number): void {
  const p = state.planes.find((x) => x.id === id);
  if (!p) throw new Error(`Missing plane ${id} in fixture`);
  p.progress = progress;
}

function syncDelivered(state: IslandsState): void {
  for (const seat of state.activeSeats) {
    state.teams[seat].deliveredCount = state.planes.filter((p) => p.seat === seat && p.progress === 57).length;
  }
}

function makeReadyState(options: {
  mode?: 'express' | 'classic';
  playerCount?: number;
  currentSeat?: Seat;
  tickets?: number;
  roll: number;
  progress?: Record<string, number>;
  emptyStreak?: number;
}): IslandsState {
  const s = createIslandsGame({
    mode: options.mode ?? 'express',
    playerCount: options.playerCount ?? 2,
    startSeat: options.currentSeat ?? 'A',
  });
  if (options.progress) {
    for (const [id, p] of Object.entries(options.progress)) {
      if (!s.planes.some((x) => x.id === id)) {
        const seat = id[0] as Seat;
        const num = Number(id.split('-')[1]);
        s.planes.push({ id: id as PlaneId, seat, number: num, progress: p });
      }
      setPlane(s, id, options.progress[id] as number);
    }
  }
  if (options.tickets !== undefined) s.teams[s.currentSeat].tickets = options.tickets;
  if (options.emptyStreak !== undefined) s.teams[s.currentSeat].emptyStreak = options.emptyStreak;
  syncDelivered(s);
  return applyIslandsRoll(s, options.roll) as IslandsState;
}

describe('islands-2 棋盘与坐标 (R01)', () => {
  it('外圈 52 格与 docs/02 ASCII 底稿逐格一致，04→05 等四处斜向相邻', () => {
    const expectedAscii = [
      '·· ·· ·· ·· ·· ·· 10 11 12 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 09 B1 13 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 08 B2 14 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 07 B3 15 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 06 B4 16 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 05 B5 17 ·· ·· ·· ·· ·· ··',
      '51 00 01 02 03 04 ·· B6 ·· 18 19 20 21 22 23',
      '50 A1 A2 A3 A4 A5 A6 ◎  C6 C5 C4 C3 C2 C1 24',
      '49 48 47 46 45 44 ·· D6 ·· 30 29 28 27 26 25',
      '·· ·· ·· ·· ·· ·· 43 D5 31 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 42 D4 32 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 41 D3 33 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 40 D2 34 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 39 D1 35 ·· ·· ·· ·· ·· ··',
      '·· ·· ·· ·· ·· ·· 38 37 36 ·· ·· ·· ·· ·· ··',
    ];

    for (let y = 0; y < 15; y++) {
      const tokens = (expectedAscii[y] as string).split(/\s+/);
      expect(tokens).toHaveLength(15);
      for (let x = 0; x < 15; x++) {
        const token = tokens[x] as string;
        if (/^\d{2}$/.test(token)) {
          const g = Number(token);
          expect(OUTER_RING_COORDS[g]).toEqual({ x, y });
        } else if (/^[ABCD][1-6]$/.test(token)) {
          const seat = token[0] as Seat;
          const lane = Number(token[1]) - 1;
          expect(HOME_LANE_COORDS[seat][lane]).toEqual({ x, y });
        } else if (token === '◎') {
          expect(CENTER_POST_OFFICE).toEqual({ x, y });
        }
      }
    }

    // Four diagonals: 04->05, 17->18, 30->31, 43->44
    for (const [a, b] of [
      [4, 5],
      [17, 18],
      [30, 31],
      [43, 44],
    ]) {
      const ca = OUTER_RING_COORDS[a]!;
      const cb = OUTER_RING_COORDS[b]!;
      expect(Math.abs(ca.x - cb.x) + Math.abs(ca.y - cb.y)).toBe(2);
      expect(Math.abs(ca.x - cb.x)).toBe(1);
      expect(Math.abs(ca.y - cb.y)).toBe(1);
    }
  });

  it('四席位旋转 90° 四次回到原位，起点分别 00/13/26/39', () => {
    const starts: Record<Seat, { x: number; y: number }> = {
      A: { x: 1, y: 6 },
      B: { x: 8, y: 1 },
      C: { x: 13, y: 8 },
      D: { x: 6, y: 13 },
    };
    for (const seat of ['A', 'B', 'C', 'D'] as Seat[]) {
      expect(coordForProgress(seat, 0)).toEqual(starts[seat]);
      expect(absoluteGrid(seat, 0)).toBe(seat === 'A' ? 0 : seat === 'B' ? 13 : seat === 'C' ? 26 : 39);
      let c = coordForProgress(seat, 0);
      for (let i = 0; i < 4; i++) c = rotate90(c);
      expect(c).toEqual(coordForProgress(seat, 0));
    }
  });

  it('启用席位与人数安全港：双人 [0,26] 安全，13/39 普通；三四人四港全安全', () => {
    expect(enabledSeatsForCount(2)).toEqual(['A', 'C']);
    expect(enabledSeatsForCount(3)).toEqual(['A', 'B', 'C']);
    expect(enabledSeatsForCount(4)).toEqual(['A', 'B', 'C', 'D']);
    expect(getActiveSafeGrids(2)).toEqual([0, 26]);
    expect(getActiveSafeGrids(3)).toEqual([0, 13, 26, 39]);
    expect(getActiveSafeGrids(4)).toEqual([0, 13, 26, 39]);
  });

  it('四个席位 p=-1..57 的坐标映射与 g=(13*seat+p)%52 完全一致', () => {
    const laneLabels = { A: 'A', B: 'B', C: 'C', D: 'D' };
    expect(laneLabels.A).toBe('A');
    for (const seat of ['A', 'B', 'C', 'D'] as Seat[]) {
      expect(coordForProgress(seat, -1)).toEqual(APRON_COORDS[seat]);
      for (let p = 0; p <= 50; p++) {
        const g = (13 * ['A', 'B', 'C', 'D'].indexOf(seat) + p) % 52;
        expect(absoluteGrid(seat, p)).toBe(g);
        expect(coordForProgress(seat, p)).toEqual(OUTER_RING_COORDS[g]);
      }
      for (let p = 51; p <= 56; p++) {
        expect(coordForProgress(seat, p)).toEqual(HOME_LANE_COORDS[seat][p - 51]);
      }
      expect(coordForProgress(seat, 57)).toEqual(CENTER_POST_OFFICE);
      // Home lane exclusive lane & last outer -> A1 mapping check
      expect(absoluteGrid(seat, 50)).toBe(seat === 'A' ? 50 : seat === 'B' ? 11 : seat === 'C' ? 24 : 37);
    }
  });
});

describe('islands-2 合法行动枚举与票规则 (R02, R08)', () => {
  it('R02: 掷4加一起飞停p0扣1票不加投；掷5加一、掷6减一仅原骰6加投', () => {
    // 4 + 1 takeoff (only apron plane A-2, plus A-1 at p0)
    const s1 = makeReadyState({ roll: 4, progress: { 'A-1': -1, 'A-2': -1 }, tickets: 1 });
    const m1 = getLegalMoves(s1).find((m) => m.planeId === 'A-1' && m.delta === 1)!;
    expect(m1.isTakeoff).toBe(true);
    expect(m1.ticketCost).toBe(1);
    expect(m1.toProgress).toBe(0);
    const after1 = applyIslandsMove(s1, m1);
    expect(after1.teams.A.tickets).toBe(0);
    expect(after1.currentSeat).toBe('C');
    expect(after1.isBonusRoll).toBe(false);

    // 5 + 1 (takeoff or in-flight)
    const s2 = makeReadyState({ roll: 5, tickets: 1, progress: { 'A-1': 10, 'A-2': -1 } });
    const inFlight2 = getLegalMoves(s2).find((m) => m.planeId === 'A-1' && m.delta === 1)!;
    const after2 = applyIslandsMove(s2, inFlight2);
    expect(after2.planes.find((p) => p.id === 'A-1')!.progress).toBe(20); // p10 + 6 = p16 -> jump +4 = p20
    expect(after2.teams.A.tickets).toBe(0);
    expect(after2.currentSeat).toBe('C'); // 5+1 does not bonus

    // 6 - 1 (in-flight and apron takeoff both valid; original roll 6 still bonus)
    const s3 = makeReadyState({ roll: 6, tickets: 1, progress: { 'A-1': 10, 'A-2': -1 } });
    const m3 = getLegalMoves(s3).find((m) => m.planeId === 'A-1' && m.delta === -1)!;
    const after3 = applyIslandsMove(s3, m3);
    expect(after3.planes.find((p) => p.id === 'A-1')!.progress).toBe(15);
    expect(after3.currentSeat).toBe('A');
    expect(after3.isBonusRoll).toBe(true);

    // Already able to take off for free (r=5 or r=6): do not offer wasted-ticket duplicate takeoff routes (docs/02 §2.3)
    const s4 = makeReadyState({ roll: 6, tickets: 1, progress: { 'A-1': -1, 'A-2': -1 } });
    const m4List = getLegalMoves(s4);
    expect(m4List).toHaveLength(1);
    const m4 = m4List[0]!;
    expect(m4.delta).toBe(0);
    expect(m4.ticketCost).toBe(0);
    expect(m4.toProgress).toBe(0);
    const after4 = applyIslandsMove(s4, m4);
    expect(after4.teams.A.tickets).toBe(1);
    expect(after4.currentSeat).toBe('A');
    expect(after4.isBonusRoll).toBe(true);

    // Classic mode: only delta 0, never tickets
    const sc = makeReadyState({ mode: 'classic', roll: 6, tickets: 1 });
    const msc = getLegalMoves(sc);
    expect(msc.every((m) => m.delta === 0 && m.ticketCost === 0)).toBe(true);
  });

  it('票边界：r=1 不能减到 0，r=6 不能加到 7；无票时只能原骰', () => {
    const s1 = makeReadyState({ roll: 1, tickets: 1, progress: { 'A-1': 5, 'A-2': -1 } });
    expect(getLegalMoves(s1).every((m) => m.delta >= 0)).toBe(true);
    const s6 = makeReadyState({ roll: 6, tickets: 1, progress: { 'A-1': 5, 'A-2': -1 } });
    expect(getLegalMoves(s6).every((m) => m.delta <= 0)).toBe(true);
    const sNoTicket = makeReadyState({ roll: 5, tickets: 0, progress: { 'A-1': 5, 'A-2': -1 } });
    expect(getLegalMoves(sNoTicket).every((m) => m.delta === 0)).toBe(true);
  });

  it('R08 + 保底免费起飞：无票全机场连掷 1、2、3，前两次空投，第三次免费起飞并清零计数', () => {
    let s = makeReadyState({ roll: 1, tickets: 0, progress: { 'A-1': -1, 'A-2': -1 }, emptyStreak: 0 });
    expect(getLegalMoves(s)).toHaveLength(0);
    s = applyIslandsEmptyRoll(s);
    expect(s.teams.A.emptyStreak).toBe(1);
    expect(s.currentSeat).toBe('C');

    // C also air-drops or moves; switch back to A via explicit turn advance
    s = makeReadyState({ roll: 2, tickets: 0, currentSeat: 'A', progress: { 'A-1': -1, 'A-2': -1 } });
    s.teams.A.emptyStreak = 1;
    expect(getLegalMoves(s)).toHaveLength(0);
    s = applyIslandsEmptyRoll(s);
    expect(s.teams.A.emptyStreak).toBe(2);

    // Third roll 3: free takeoff
    s = makeReadyState({ roll: 3, tickets: 0, currentSeat: 'A', progress: { 'A-1': -1, 'A-2': -1 } });
    s.teams.A.emptyStreak = 2;
    const legal = getLegalMoves(s);
    expect(legal.length).toBeGreaterThan(0);
    expect(legal.every((m) => m.isTakeoff && m.isFreeTakeoff && m.ticketCost === 0 && m.delta === 0)).toBe(true);
    // 保底时不显示浪费票的重复选项
    const after = applyIslandsMove(s, legal[0]!);
    expect(after.teams.A.emptyStreak).toBe(0);
    expect(after.teams.A.tickets).toBe(0);
    expect(after.planes.filter((p) => p.seat === 'A' && p.progress === 0).length).toBe(1);
  });

  it('等价飞机合并：同起点/终点/代价/后果合并为最小编号并保留 equivalentPlaneIds', () => {
    // Two apron planes in classic with r=6: both identical, merged to A-1
    const s = makeReadyState({ mode: 'classic', roll: 6, progress: { 'A-1': -1, 'A-2': -1, 'A-3': 10, 'A-4': 20 } });
    const apronMoves = getLegalMoves(s).filter((m) => m.isTakeoff);
    expect(apronMoves).toHaveLength(1);
    expect(apronMoves[0]!.planeId).toBe('A-1');
    expect(apronMoves[0]!.equivalentPlaneIds.sort()).toEqual(['A-1', 'A-2']);

    // Two planes on same progress in-flight are equivalent for delta 0
    const s2 = makeReadyState({ mode: 'classic', roll: 3, progress: { 'A-1': 7, 'A-2': 7, 'A-3': -1, 'A-4': -1 } });
    const m0 = getLegalMoves(s2).find((m) => m.delta === 0)!;
    expect(m0.planeId).toBe('A-1');
    expect(m0.equivalentPlaneIds).toEqual(['A-1', 'A-2']);
    // Can also submit non-representative equivalent plane id
    const after = applyIslandsMove(s2, { planeId: 'A-2', delta: 0 });
    expect(after.planes.find((p) => p.id === 'A-2')!.progress).toBe(10);
  });
});

describe('islands-2 飞跃、加投与判胜 (R03, R04, R04d)', () => {
  it('R04: 自然落点 p16/p20/p32/p48 分别停在 20/32/36/48，无二次飞跃', () => {
    const cases: Array<[number, number, string]> = [
      [12, 16, 'stop-at-entry'], // 12 + 4 = 16 -> jumps to 20 (via origin 16 test below too)
      [16, 20, 'stop-at-entry'], // origin 12 roll 4 lands 16 -> 20
      [20, 32, 'cross-sea'],
      [32, 36, 'jump'],
      [48, 48, 'none'],
    ];
    // Direct p16, p20, p32, p48 natural landing tests:
    // origin 10 roll 6 -> natural 16 -> 20 (stop-at-entry)
    // origin 14 roll 6 -> natural 20 -> 32 (cross-sea)
    // origin 26 roll 6 -> natural 32 -> 36 (jump, no further jump to 40)
    // origin 42 roll 6 -> natural 48 -> 48 (no jump)
    void cases;
    const s16 = makeReadyState({ roll: 6, progress: { 'A-1': 10, 'A-2': -1 } });
    const r16 = getLegalMoves(s16, 6).find((m) => m.delta === 0)!;
    expect(r16.preview.naturalProgress).toBe(16);
    expect(r16.toProgress).toBe(20);
    expect(r16.preview.flyoverType).toBe('stop-at-entry');

    const s20 = makeReadyState({ roll: 6, progress: { 'A-1': 14, 'A-2': -1 } });
    const r20 = getLegalMoves(s20, 6).find((m) => m.delta === 0)!;
    expect(r20.preview.naturalProgress).toBe(20);
    expect(r20.toProgress).toBe(32);
    expect(r20.preview.flyoverType).toBe('cross-sea');

    const s32 = makeReadyState({ roll: 6, progress: { 'A-1': 26, 'A-2': -1 } });
    const r32 = getLegalMoves(s32, 6).find((m) => m.delta === 0)!;
    expect(r32.preview.naturalProgress).toBe(32);
    expect(r32.toProgress).toBe(36);

    const s48 = makeReadyState({ roll: 6, progress: { 'A-1': 42, 'A-2': -1 } });
    const r48 = getLegalMoves(s48, 6).find((m) => m.delta === 0)!;
    expect(r48.preview.naturalProgress).toBe(48);
    expect(r48.toProgress).toBe(48);
    expect(r48.preview.flyoverType).toBe('none');
  });

  it('R04d: p13 掷 3 停在 p20 提示「停在入口（不连飞）」；p17 掷 3 止于 p32', () => {
    const s1 = makeReadyState({ roll: 3, progress: { 'A-1': 13, 'A-2': -1 } });
    const m1 = getLegalMoves(s1).find((m) => m.delta === 0)!;
    expect(m1.preview.naturalProgress).toBe(16);
    expect(m1.toProgress).toBe(20);
    expect(m1.preview.flyoverType).toBe('stop-at-entry');
    expect(m1.prompt).toBe(STOP_AT_ENTRY_TEXT);
    expect(m1.preview.notes).toContain('停在入口（不连飞）');
    const after1 = applyIslandsMove(s1, m1);
    expect(after1.planes.find((p) => p.id === 'A-1')!.progress).toBe(20);

    const s2 = makeReadyState({ roll: 3, progress: { 'A-1': 17, 'A-2': -1 } });
    const m2 = getLegalMoves(s2).find((m) => m.delta === 0)!;
    expect(m2.preview.naturalProgress).toBe(20);
    expect(m2.toProgress).toBe(32);
    expect(m2.preview.flyoverType).toBe('cross-sea');
    expect(m2.prompt).not.toBe(STOP_AT_ENTRY_TEXT);
  });

  it('R03: 固定连续 6、6 后换人且不罚回；首投已获胜直接结束不加投', () => {
    let s = makeReadyState({ roll: 6, progress: { 'A-1': 1, 'A-2': -1 }, tickets: 0 });
    s = applyIslandsMove(s, { planeId: 'A-1', delta: 0 });
    expect(s.currentSeat).toBe('A');
    expect(s.isBonusRoll).toBe(true);
    expect(s.lastRoll).toBeNull();
    expect(s.phase).toBe('awaiting-roll');
    // Position after roll 6 from p1: natural 7 (not jump)
    expect(s.planes.find((p) => p.id === 'A-1')!.progress).toBe(7);

    s = applyIslandsRoll(s, 6) as IslandsState;
    s = applyIslandsMove(s, { planeId: 'A-1', delta: 0 });
    // Natural 7+6=13 -> p13 is safe harbor start, no jump -> 13
    expect(s.planes.find((p) => p.id === 'A-1')!.progress).toBe(13);
    expect(s.currentSeat).toBe('C');
    expect(s.isBonusRoll).toBe(false);

    // First roll wins: A-1 at p52 roll 5 (delta 0? p52+5=57 exact -> wins when only 1 plane left undelivered)
    const w = createIslandsGame({ mode: 'express', playerCount: 2, startSeat: 'A' });
    setPlane(w, 'A-2', 57);
    w.teams.A.deliveredCount = 1;
    const wRolled = applyIslandsRoll(w, 5) as IslandsState;
    setPlane(wRolled, 'A-1', 52);
    const afterWin = applyIslandsMove(wRolled, { planeId: 'A-1', delta: 0 });
    expect(afterWin.winner).toBe('A');
    expect(afterWin.phase).toBe('finished');
    expect(afterWin.isBonusRoll).toBe(false);
  });
});

describe('islands-2 碰撞、安全港、补票与回弹 (R04a, R04b, R05, R06, R07)', () => {
  it('R04a: 双人 13、39 可撞回，00、26 安全共存；三人 39 安全共存', () => {
    // 2p: A-1 at p5 roll 8? Use r to land on absolute grid 13 = A's p13 -> origin p7 roll 6 -> p13 safe harbor! Instead use r=3 from p10 -> natural 13 -> jumps to 17... need exact landing 13: origin p10 roll 3 lands 13 (13 is NOT in jump set, safe harbor grid 13). For 2p grid 13 NOT safe -> captures enemy on grid 13.
    const s2p13 = makeReadyState({
      playerCount: 2,
      roll: 3,
      progress: { 'A-1': 10, 'A-2': -1, 'C-1': 39 }, // C p39 -> (26+39)%52 = 13
    });
    expect(absoluteGrid('C', 39)).toBe(13);
    const m1 = getLegalMoves(s2p13).find((x) => x.planeId === 'A-1' && x.delta === 0)!;
    expect(m1.preview.landsInSafeHarbor).toBe(false);
    expect(m1.preview.capturedPlaneIds).toContain('C-1');
    const a1 = applyIslandsMove(s2p13, m1);
    expect(a1.planes.find((p) => p.id === 'C-1')!.progress).toBe(-1);

    // 2p grid 39: A p39 landing -> origin p33 roll 6 -> natural 39 (39 not jump) -> captures C on grid 39 (C p13 -> 26+13=39)
    const s2p39 = makeReadyState({
      playerCount: 2,
      roll: 6,
      progress: { 'A-1': 33, 'A-2': -1, 'C-1': 13 },
    });
    const m39 = getLegalMoves(s2p39).find((x) => x.planeId === 'A-1' && x.delta === 0)!;
    expect(m39.preview.landsInSafeHarbor).toBe(false);
    expect(m39.preview.capturedPlaneIds).toContain('C-1');

    // 2p 00 safe: C p26 lands on absolute grid (26+26)%52 = 52%52 = 0 (A start). C origin p23 roll 3 -> natural p26, grid 0 safe.
    const sSafe00 = makeReadyState({
      playerCount: 2,
      currentSeat: 'C',
      roll: 3,
      progress: { 'C-1': 23, 'C-2': -1, 'A-1': 0, 'A-2': -1 },
    });
    const mSafe00 = getLegalMoves(sSafe00).find((x) => x.planeId === 'C-1' && x.delta === 0)!;
    expect(mSafe00.preview.landingGrid).toBe(0);
    expect(mSafe00.preview.landsInSafeHarbor).toBe(true);
    expect(mSafe00.preview.capturedPlaneIds).toHaveLength(0);

    // 2p 26 safe: A p26 landing on C start
    const sSafe26 = makeReadyState({
      playerCount: 2,
      roll: 3,
      progress: { 'A-1': 23, 'A-2': -1, 'C-1': 0, 'C-2': -1 },
    });
    const mSafe26 = getLegalMoves(sSafe26).find((x) => x.planeId === 'A-1' && x.delta === 0)!;
    expect(mSafe26.preview.landingGrid).toBe(26);
    expect(mSafe26.preview.landsInSafeHarbor).toBe(true);
    expect(mSafe26.preview.capturedPlaneIds).toHaveLength(0);

    // 3p grid 39 safe: A p39 with C enemy on grid 39
    const s3p39 = makeReadyState({
      playerCount: 3,
      roll: 6,
      progress: { 'A-1': 33, 'A-2': -1, 'C-1': 13 },
    });
    const m3 = getLegalMoves(s3p39).find((x) => x.planeId === 'A-1' && x.delta === 0)!;
    expect(m3.preview.landsInSafeHarbor).toBe(true);
    expect(m3.preview.capturedPlaneIds).toHaveLength(0);
  });

  it('R05: 只在最终普通落点撞机，起点/路径/跳跃入口不撞，同队叠机不封路', () => {
    // A at p13 roll 3 -> natural p16 -> jump p20. Put C enemies at grid of p13 (origin), p14/p15 (path), p16 (natural), p20 (final).
    // Absolute grid for A p = p, for C p_c = (26 + p_c) % 52 = target grid => p_c = (target - 26 + 52) % 52.
    const cAtGrid = (g: number) => (g - 26 + 52) % 52;
    const s = makeReadyState({
      roll: 3,
      progress: {
        'A-1': 13,
        'A-2': 10,
        'C-1': cAtGrid(13), // origin
        'C-2': cAtGrid(14), // path
      },
    });
    // Place additional C plane via manual push
    s.planes.push({ id: 'C-3', seat: 'C', number: 3, progress: cAtGrid(16) });
    s.planes.push({ id: 'C-4', seat: 'C', number: 4, progress: cAtGrid(20) });
    const m = getLegalMoves(s).find((x) => x.planeId === 'A-1' && x.delta === 0)!;
    expect(m.preview.finalProgress).toBe(20);
    expect(m.preview.capturedPlaneIds.sort()).toEqual(['C-4']); // Only C at landing grid 20!
    // Same-team plane at landing grid 20 is NOT captured and doesn't block:
    s.planes.push({ id: 'A-3', seat: 'A', number: 3, progress: 20 });
    const m2 = getLegalMoves(s).find((x) => x.planeId === 'A-1' && x.delta === 0)!;
    expect(m2.preview.capturedPlaneIds).not.toContain('A-3');
    const after = applyIslandsMove(s, m2);
    expect(after.planes.find((p) => p.id === 'A-3')!.progress).toBe(20);
  });

  it('R06: 被撞方两架叠机同回机场，每队只补 1 票（余票 0→1、2→2），经典始终为 0', () => {
    for (const startTickets of [0, 2]) {
      const s = makeReadyState({
        roll: 4,
        progress: { 'A-1': 10, 'A-2': -1, 'C-1': 12, 'C-2': 12 },
        tickets: 1,
      });
      s.teams.C.tickets = startTickets;
      // A p14 lands on absolute grid 14 -> C p14? Let's put C at grid 14: C p = (14-26+52)%52 = 40
      setPlane(s, 'C-1', 40);
      setPlane(s, 'C-2', 40);
      const m = getLegalMoves(s).find((x) => x.planeId === 'A-1' && x.delta === 0)!;
      expect(m.preview.capturedPlaneIds).toEqual(['C-1', 'C-2']);
      expect(m.preview.defenderTicketGain.C).toBe(startTickets === 0 ? 1 : 0);
      const after = applyIslandsMove(s, m);
      expect(after.planes.find((p) => p.id === 'C-1')!.progress).toBe(-1);
      expect(after.planes.find((p) => p.id === 'C-2')!.progress).toBe(-1);
      expect(after.teams.C.tickets).toBe(startTickets === 0 ? 1 : 2);
      expect(after.teams.A.tickets).toBe(1); // mover doesn't lose ticket on delta 0
    }

    const sc = makeReadyState({
      mode: 'classic',
      roll: 4,
      progress: { 'A-1': 10, 'A-2': -1, 'A-3': -1, 'A-4': -1, 'C-1': 40, 'C-2': 40, 'C-3': -1, 'C-4': -1 },
    });
    const mc = getLegalMoves(sc)[0]!;
    const ac = applyIslandsMove(sc, mc);
    expect(ac.teams.C.tickets).toBe(0);
  });

  it('R04b: 首送前余 0/1/2 补票变 1/2/2；调点送达先扣后补回 2；非首送/重放/经典不补', () => {
    for (const [beforeTickets, expectedTickets] of [
      [0, 1],
      [1, 2],
      [2, 2],
    ] as Array<[number, number]>) {
      const s = makeReadyState({
        roll: 5,
        tickets: beforeTickets,
        progress: { 'A-1': 53, 'A-2': 10 },
      });
      // Choose delta 0 from p53 roll 5 -> bounce to 56 (not delivered). Use roll 4 from p53 -> 57 exact.
      const s4 = makeReadyState({
        roll: 4,
        tickets: beforeTickets,
        progress: { 'A-1': 53, 'A-2': 10 },
      });
      const m = getLegalMoves(s4).find((x) => x.delta === 0)!;
      expect(m.preview.finalProgress).toBe(57);
      expect(m.preview.isFirstDelivery).toBe(true);
      const after = applyIslandsMove(s4, m);
      expect(after.teams.A.tickets).toBe(expectedTickets);
      expect(after.teams.A.deliveredCount).toBe(1);
      void s;
    }

    // 调点送达：p53 原骰 5，delta=-1 -> d=4 走到 57。起始 2 票：先扣 1 变 1，首送补 1 回到 2。
    const st = makeReadyState({ roll: 5, tickets: 2, progress: { 'A-1': 53, 'A-2': 10 } });
    const mt = getLegalMoves(st).find((x) => x.delta === -1)!;
    expect(mt.toProgress).toBe(57);
    expect(mt.ticketCost).toBe(1);
    const afterT = applyIslandsMove(st, mt);
    expect(afterT.teams.A.tickets).toBe(2);
    expect(afterT.teams.A.deliveredCount).toBe(1);

    // 重放保护：对同一状态用旧版本或已变更阶段重复提交 -> 抛错且票数不变
    expect(() => applyIslandsMove(afterT, mt, { expectedVersion: st.version })).toThrow();
    expect(afterT.teams.A.tickets).toBe(2);

    // 末送 / 非首送：deliveredCount >= 1 时送达不再补票
    const sSecond = makeReadyState({ roll: 4, tickets: 0, progress: { 'A-1': 53, 'A-2': 57 } });
    sSecond.teams.A.deliveredCount = 1;
    const mSecond = getLegalMoves(sSecond).find((x) => x.delta === 0)!;
    expect(mSecond.preview.isFirstDelivery).toBe(false);
    const afterSecond = applyIslandsMove(sSecond, mSecond);
    expect(afterSecond.teams.A.tickets).toBe(0);
    expect(afterSecond.winner).toBe('A'); // both delivered -> win

    // 经典不补
    const sc = makeReadyState({
      mode: 'classic',
      roll: 4,
      progress: { 'A-1': 53, 'A-2': -1, 'A-3': -1, 'A-4': -1, 'C-1': 0, 'C-2': -1, 'C-3': -1, 'C-4': -1 },
    });
    const mc = getLegalMoves(sc)[0]!;
    const ac = applyIslandsMove(sc, mc);
    expect(ac.teams.A.tickets).toBe(0);
    expect(ac.teams.A.deliveredCount).toBe(1);
  });

  it('R07: p53 原骰 5 原点走回弹到 56、减一到 57、回弹只判最终位置；p56 掷 6 到 52', () => {
    const s = makeReadyState({ roll: 5, tickets: 2, progress: { 'A-1': 53, 'A-2': -1 } });
    const origin = getLegalMoves(s).find((m) => m.delta === 0)!;
    const minus = getLegalMoves(s).find((m) => m.delta === -1)!;
    expect(origin.preview.naturalProgress).toBe(58);
    expect(origin.preview.bounced).toBe(true);
    expect(origin.preview.bounceCells).toBe(1);
    expect(origin.toProgress).toBe(56);
    expect(origin.preview.delivered).toBe(false);
    expect(minus.toProgress).toBe(57);
    expect(minus.preview.delivered).toBe(true);

    const s56 = makeReadyState({ roll: 6, tickets: 0, progress: { 'A-1': 56, 'A-2': 57 } });
    const m56 = getLegalMoves(s56).find((m) => m.delta === 0)!;
    expect(m56.toProgress).toBe(52);
  });

  it('分段路径坐标预览与状态纯函数不变性', () => {
    const s = makeReadyState({ roll: 6, tickets: 1, progress: { 'A-1': 14, 'A-2': -1 } });
    const snapshotBefore = serializeIslandsSnapshot(s);
    const moves = getLegalMoves(s);
    const crossSea = moves.find((m) => m.delta === 0)!;
    expect(crossSea.preview.segments).toEqual([
      [14, 20],
      [20, 32],
    ]);
    expect(crossSea.preview.coordinates).toEqual([
      [coordForProgress('A', 14), coordForProgress('A', 20)],
      [coordForProgress('A', 20), coordForProgress('A', 32)],
    ]);
    // Pure function: input state not mutated by getLegalMoves or applyIslandsMove
    const after = applyIslandsMove(s, crossSea);
    expect(serializeIslandsSnapshot(s)).toBe(snapshotBefore);
    expect(after.version).toBe(s.version + 1);
    const restored = deserializeIslandsSnapshot(serializeIslandsSnapshot(after));
    expect(restored).toEqual(after);
  });
});

describe('islands-2 强制花票起飞特例 (R04c) 与 AI 评分', () => {
  it('R04c: 仅机场机有票掷 4，无路计数 0、1 强制花票提示并超时起飞；计数 2 免费起飞', () => {
    for (const streak of [0, 1]) {
      const s = makeReadyState({
        roll: 4,
        tickets: 1,
        progress: { 'A-1': -1, 'A-2': -1 },
        emptyStreak: streak,
      });
      const legal = getLegalMoves(s);
      expect(legal).toHaveLength(1);
      const m = legal[0]!;
      expect(m.forcedTicketTakeoff).toBe(true);
      expect(m.ticketCost).toBe(1);
      expect(m.prompt).toBe('原骰 4，须用 1 张风票调到 5 起飞，不能跳过');
      expect(m.delta).toBe(1);
      // Cannot air-drop skip when legal moves exist
      expect(() => applyIslandsEmptyRoll(s)).toThrow();

      // Timeout /托管 preferFree=true: free set is empty -> executes only paid takeoff
      const chosen = chooseIslandsAiMove(s, true)!;
      expect(chosen.ticketCost).toBe(1);
      const after = applyIslandsMove(s, chosen);
      expect(after.teams.A.tickets).toBe(0);
      expect(after.teams.A.emptyStreak).toBe(0);
      expect(after.planes.find((p) => p.id === chosen.planeId)!.progress).toBe(0);
    }

    // streak 2: free takeoff, no wasted-ticket duplicate routes
    const s2 = makeReadyState({
      roll: 4,
      tickets: 1,
      progress: { 'A-1': -1, 'A-2': -1 },
      emptyStreak: 2,
    });
    const legal2 = getLegalMoves(s2);
    expect(legal2.every((m) => m.ticketCost === 0 && m.isFreeTakeoff)).toBe(true);
    expect(legal2.every((m) => !m.forcedTicketTakeoff)).toBe(true);
    const after2 = applyIslandsMove(s2, legal2[0]!);
    expect(after2.teams.A.tickets).toBe(1);
    expect(after2.teams.A.emptyStreak).toBe(0);
  });

  it('试算口径：A1 在 p14、C1 在 p45，原骰 6：跨海净前进 18 vs 减一拦截撞回 C 且两者均加投', () => {
    // C p45 -> absolute grid (26 + 45) % 52 = 19. A landing on p19 = absolute grid 19 -> delta -1 (14+6-1 = 19).
    const s = makeReadyState({ roll: 6, tickets: 1, progress: { 'A-1': 14, 'A-2': -1, 'C-1': 45 } });
    const moves = getLegalMoves(s);
    const crossSea = moves.find((m) => m.delta === 0)!;
    const intercept = moves.find((m) => m.planeId === 'A-1' && m.delta === -1)!;
    expect(crossSea.toProgress).toBe(32);
    expect(crossSea.preview.progressGain).toBe(18);
    expect(crossSea.preview.capturedPlaneIds).toHaveLength(0);
    expect(intercept.toProgress).toBe(19);
    expect(intercept.preview.capturedPlaneIds).toEqual(['C-1']);
    expect(intercept.preview.defenderTicketGain.C).toBe(1); // C 当前 1 票已满 1? 上限 2 -> 变 2

    const afterCross = applyIslandsMove(s, crossSea);
    expect(afterCross.isBonusRoll).toBe(true);
    expect(afterCross.currentSeat).toBe('A');
    const afterIntercept = applyIslandsMove(s, intercept);
    expect(afterIntercept.isBonusRoll).toBe(true);
    expect(afterIntercept.teams.C.tickets).toBe(2); // 1 + 1 capped at 2
  });

  it('docs/02 §4 示例：p53 掷 5 减一送达获胜；AI 偏向送达 +100', () => {
    const s = makeReadyState({ roll: 5, tickets: 1, progress: { 'A-1': 53, 'A-2': 57 } });
    s.teams.A.deliveredCount = 1;
    const best = chooseIslandsAiMove(s)!;
    expect(best.delta).toBe(-1);
    expect(best.toProgress).toBe(57);
    const after = applyIslandsMove(s, best);
    expect(after.winner).toBe('A');
  });

  it('轮换顺序 A→B→C→D 跳过空席位；快照校验 rulesVersion 与票数', () => {
    expect(nextSeatInOrder('A', ['A', 'C'])).toBe('C');
    expect(nextSeatInOrder('C', ['A', 'C'])).toBe('A');
    expect(nextSeatInOrder('A', ['A', 'B', 'C'])).toBe('B');
    expect(nextSeatInOrder('B', ['A', 'B', 'D'])).toBe('D');
    expect(ISLANDS_RULES_VERSION).toBe('islands-2');

    const s = createIslandsGame({ mode: 'express', playerCount: 2 });
    const bad = JSON.parse(serializeIslandsSnapshot(s));
    bad.rulesVersion = 'islands-1';
    expect(() => deserializeIslandsSnapshot(JSON.stringify(bad))).toThrow();
    bad.rulesVersion = 'islands-2';
    bad.teams.A.tickets = 5;
    expect(() => deserializeIslandsSnapshot(JSON.stringify(bad))).toThrow();
  });

  it('经典模式完整 AI 模拟可正常收敛分出胜负', async () => {
    const { createLcgRng, rollDie, stepIslandsWithRoll } = await import('../src/index.js');
    const rng = createLcgRng(4757);
    let state = createIslandsGame({ mode: 'classic', playerCount: 2 });
    let steps = 0;
    while (state.phase !== 'finished' && steps < 5000) {
      const r = rollDie(rng);
      state = stepIslandsWithRoll(state, r, false).state;
      steps++;
    }
    expect(state.phase).toBe('finished');
    expect(state.winner !== null).toBe(true);
  });

  it('四角机场坐标顺时针 A(左上)→B(右上)→C(右下)→D(左下)、付费起飞预览扣票与经典模式撞机事件', async () => {
    const { APRON_COORDS } = await import('../src/index.js');
    expect(APRON_COORDS.A.x).toBeLessThan(7);
    expect(APRON_COORDS.A.y).toBeLessThan(7);
    expect(APRON_COORDS.B.x).toBeGreaterThan(7);
    expect(APRON_COORDS.B.y).toBeLessThan(7);
    expect(APRON_COORDS.C.x).toBeGreaterThan(7);
    expect(APRON_COORDS.C.y).toBeGreaterThan(7);
    expect(APRON_COORDS.D.x).toBeLessThan(7);
    expect(APRON_COORDS.D.y).toBeGreaterThan(7);

    // Paid takeoff preview shows ticketDelta = -1 and ticketsAfter = 0
    const sPaid = makeReadyState({ roll: 4, tickets: 1, progress: { 'A-1': -1, 'A-2': -1 } });
    const mPaid = getLegalMoves(sPaid)[0]!;
    expect(mPaid.delta).toBe(1);
    expect(mPaid.ticketCost).toBe(1);
    expect(mPaid.preview.ticketDelta).toBe(-1);
    expect(mPaid.preview.ticketsAfter).toBe(0);

    // Classic mode emits captured event with empty compensation
    const sClassic = makeReadyState({ mode: 'classic', roll: 3, progress: { 'A-1': 2, 'C-1': 31 } });
    // A at p2 + 3 = p5 (abs grid 5); C at p31 => abs grid (26+31)%52 = 5!
    const mClassic = getLegalMoves(sClassic).find((m) => m.planeId === 'A-1')!;
    const res = applyIslandsMove(sClassic, mClassic, { withEvents: true });
    const capEvt = res.events.find((e) => e.type === 'captured');
    expect(capEvt).toBeDefined();
    expect(capEvt?.type === 'captured' ? capEvt.victims.length : 0).toBe(1);
    expect(res.state.teams.C.tickets).toBe(0);
  });
});
