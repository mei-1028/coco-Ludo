import type { Coord, Seat } from '../types.js';
import type { IslandsMode } from './board.js';

export type { IslandsMode };

export type PlaneId = `${Seat}-${number}`;

export interface PlaneState {
  id: PlaneId;
  seat: Seat;
  /** 1-based plane number within the team (1..2 for express, 1..4 for classic). */
  number: number;
  /** -1 apron, 0..50 outer, 51..56 home lane, 57 delivered. */
  progress: number;
}

export type IslandsPhase = 'awaiting-roll' | 'awaiting-move' | 'finished';

export interface IslandsTeamState {
  seat: Seat;
  tickets: number;
  emptyStreak: number;
  deliveredCount: number;
}

export interface IslandsState {
  rulesVersion: 'islands-2';
  gameId: string;
  mode: IslandsMode;
  playerCount: number;
  activeSeats: Seat[];
  /** Outer ring absolute grids that act as safe harbors for this game. */
  safeGrids: number[];
  version: number;
  rollId: number;
  teams: Record<Seat, IslandsTeamState>;
  planes: PlaneState[];
  currentSeat: Seat;
  /** Original die r (1..6) for the current pending roll, or null when awaiting roll. */
  lastRoll: number | null;
  isBonusRoll: boolean;
  phase: IslandsPhase;
  winner: Seat | null;
  /** Total number of completed or in-progress rolls (audit / replay helper). */
  totalRolls: number;
}

export type FlyoverType = 'none' | 'jump' | 'cross-sea' | 'stop-at-entry';

export interface MovePreview {
  /** Natural landing relative progress before jumps (takeoff lands on p0). */
  naturalProgress: number;
  /** Final relative progress after jump and bounce. */
  finalProgress: number;
  /** Effective delta including ticket adjustment (0 for takeoff). */
  effectiveDelta: number;
  flyoverType: FlyoverType;
  /** Ordered waypoints: origin -> natural landing -> jump destination (if any). */
  segments: number[][];
  /** Coordinate waypoints corresponding to segments, for frontend animation. */
  coordinates: Coord[][];
  bounced: boolean;
  bounceCells: number;
  /** Whether a cross-sea or +4 jump occurred. */
  jumped: boolean;
  /** Final landing absolute outer grid if final position is on outer ring, else null. */
  landingGrid: number | null;
  /** Absolute outer grid for origin if on outer ring, else null. */
  originGrid: number | null;
  /** Opponent plane ids knocked back to their apron. */
  capturedPlaneIds: PlaneId[];
  /** Per-seat count of captured planes. */
  capturedBySeat: Partial<Record<Seat, number>>;
  /** Per-seat bonus ticket granted due to being knocked back (0 in classic or capped at 2). */
  defenderTicketGain: Record<Seat, number>;
  /** Whether the final landing sits on an active safe harbor. */
  landsInSafeHarbor: boolean;
  /** Whether this move delivers the plane (reaches p57). */
  delivered: boolean;
  /** True if this is the team's first delivery (0 -> 1), granting +1 ticket in express. */
  isFirstDelivery: boolean;
  /** Ticket gained from first delivery (0 if already >=1, >=2 cap, or classic). */
  deliveryTicketGain: number;
  /** Net ticket change for the mover (negative of ticket cost + gains). */
  ticketDelta: number;
  ticketsAfter: number;
  winsGame: boolean;
  /** Net progress change used in AI scoring (takeoff = 6, otherwise finalProgress - origin). */
  progressGain: number;
  notes: string[];
}

export interface LegalMove {
  /** Stable key: `${planeId}:${delta}`. */
  key: string;
  planeId: PlaneId;
  /** Representative smallest plane id; `equivalentPlaneIds` lists all merged planes. */
  equivalentPlaneIds: PlaneId[];
  seat: Seat;
  fromProgress: number;
  toProgress: number;
  /** Ticket adjustment relative to original roll r: -1, 0, +1. */
  delta: number;
  ticketCost: number;
  isTakeoff: boolean;
  isFreeTakeoff: boolean;
  forcedTicketTakeoff: boolean;
  prompt: string | null;
  preview: MovePreview;
  /** Score computed per docs/06 AI formula. */
  score: number;
}

export type IslandsEvent =
  | {
      type: 'rolled';
      seat: Seat;
      rollId: number;
      value: number;
      isBonusRoll: boolean;
      freeTakeoffAvailable: boolean;
    }
  | {
      type: 'moved';
      seat: Seat;
      planeId: PlaneId;
      from: number;
      to: number;
      delta: number;
      ticketsSpent: number;
      ticketsAfter: number;
      flyoverType: FlyoverType;
      bounced: boolean;
      segments: number[][];
      preview: MovePreview;
    }
  | {
      type: 'captured';
      attacker: Seat;
      victims: { planeId: PlaneId; seat: Seat; from: number }[];
      compensationBySeat: Partial<Record<Seat, number>>;
    }
  | {
      type: 'delivered';
      seat: Seat;
      planeId: PlaneId;
      deliveredCount: number;
      ticketGain: number;
    }
  | {
      type: 'emptyRoll';
      seat: Seat;
      emptyStreak: number;
      freeTakeoffNext: boolean;
    }
  | {
      type: 'turnChanged';
      fromSeat: Seat;
      toSeat: Seat;
      reason: 'move' | 'bonus-exhausted' | 'empty-roll' | 'no-legal-move';
    }
  | {
      type: 'bonusRoll';
      seat: Seat;
      reason: 'original-six';
    }
  | {
      type: 'finished';
      winner: Seat;
    };
