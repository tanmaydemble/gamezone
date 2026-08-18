import { describeSequenceRoster } from "./sequence";
import type { PlayerId, Result, TeamId } from "./types";

/**
 * The contract every game module implements. The lobby/chat/room layer never
 * imports a concrete game — it only ever holds a `GameModule` looked up by id,
 * so Catan/Uno slot in later without touching the shell.
 *
 * `TState` is the authoritative state (server only). `TView` is the masked
 * per-player projection: a player sees their own hand in full and everyone
 * else's only as counts.
 */
export interface GameModule<TState = unknown, TMove = unknown, TView = unknown> {
  readonly meta: GameMeta;
  /** Build the initial authoritative state. Pure: no I/O, no sockets, no db. */
  createGame(players: GamePlayer[], config: GameConfig): Result<TState>;
  /** Mask `state` down to what `playerId` is allowed to know. */
  getStateFor(state: TState, playerId: PlayerId): TView;
  /** Validate + apply an intended move. Returns the next state, never mutates. */
  applyMove(state: TState, playerId: PlayerId, move: TMove): Result<TState>;
  /** Win detection, re-run after every applied move. */
  checkWin(state: TState): WinResult;
}

export interface GamePlayer {
  id: PlayerId;
  name: string;
  /** Position in the interleaved turn order. */
  seatIndex: number;
  teamId: TeamId;
}

/** Teams (in order) handed to a game module, plus that game's own options blob. */
export interface GameConfig {
  /** Team ids in display order; index doubles as chip color. */
  teamIds: TeamId[];
  options: Record<string, unknown>;
}

export type WinResult =
  | { done: false }
  | { done: true; winningTeamId: TeamId }
  | { done: true; winningTeamId: null; reason: "draw" };

type GameImplStatus = "playable" | "planned";

/**
 * Roster rules are declarative so the *same* validator runs on the server (which
 * enforces them) and in the browser (which explains them live as players drag
 * themselves around).
 */
export interface GameMeta {
  id: string;
  name: string;
  blurb: string;
  status: GameImplStatus;
  minPlayers: number;
  maxPlayers: number;
  minTeams: number;
  maxTeams: number;
  defaultTeams: number;
  /** Sequence: every team must be the same size. */
  requireEqualTeams: boolean;
  /** 1 for games where everyone plays for themselves; null for no limit. */
  maxTeamSize: number | null;
  /** Exact totals the game allows, or null when any total in range works. */
  allowedPlayerCounts: number[] | null;
  /** Short human summary of the roster rules, shown in the lobby. */
  rosterHint: string;
  supportsSpectators: boolean;
}

export const GAME_CATALOG: readonly GameMeta[] = [
  {
    id: "sequence",
    name: "Sequence",
    blurb: "10x10 board, two decks, five in a row. Teammates share a chip color.",
    status: "playable",
    minPlayers: 2,
    maxPlayers: 12,
    minTeams: 2,
    maxTeams: 3,
    defaultTeams: 2,
    requireEqualTeams: true,
    maxTeamSize: null,
    // Official rulebook: 2–12 players, divisible by 2 or 3, in 2 or 3 equal teams.
    allowedPlayerCounts: [2, 3, 4, 6, 8, 9, 10, 12],
    rosterHint: "2 or 3 equal teams · 2, 3, 4, 6, 8, 9, 10 or 12 players",
    supportsSpectators: true,
  },
  {
    id: "uno",
    name: "Uno",
    blurb: "Match color or number, first to empty their hand wins.",
    status: "planned",
    minPlayers: 2,
    maxPlayers: 10,
    minTeams: 2,
    maxTeams: 10,
    defaultTeams: 2,
    requireEqualTeams: false,
    maxTeamSize: 1,
    allowedPlayerCounts: null,
    rosterHint: "2–10 players, everyone for themselves",
    supportsSpectators: true,
  },
  {
    id: "catan",
    name: "Catan",
    blurb: "Settle the island, trade resources, first to 10 victory points.",
    status: "planned",
    minPlayers: 3,
    maxPlayers: 4,
    minTeams: 3,
    maxTeams: 4,
    defaultTeams: 3,
    requireEqualTeams: false,
    maxTeamSize: 1,
    allowedPlayerCounts: null,
    rosterHint: "3–4 players, everyone for themselves",
    supportsSpectators: true,
  },
];

export function findGameMeta(gameId: string): GameMeta | undefined {
  return GAME_CATALOG.find((g) => g.id === gameId);
}

/** How many members a team may hold, given the game and how many teams exist. */
export function teamCapacity(meta: GameMeta, teamCount: number): number {
  const evenShare = Math.floor(meta.maxPlayers / Math.max(1, teamCount));
  return Math.max(1, Math.min(meta.maxTeamSize ?? evenShare, evenShare));
}

/**
 * Why this roster can't start a game, or null when it's legal.
 * `teamSizes` is the member count of each team, in display order.
 */
export function validateRoster(meta: GameMeta, teamSizes: number[]): string | null {
  if (teamSizes.length < meta.minTeams) {
    return `${meta.name} needs at least ${meta.minTeams} teams.`;
  }
  if (teamSizes.length > meta.maxTeams) {
    return `${meta.name} allows at most ${meta.maxTeams} teams.`;
  }

  const empty = teamSizes.findIndex((size) => size === 0);
  if (empty !== -1) return `Team ${empty + 1} is empty — drag someone in or remove the team.`;

  const total = teamSizes.reduce((sum, size) => sum + size, 0);
  if (total < meta.minPlayers) return `${meta.name} needs at least ${meta.minPlayers} players.`;
  if (total > meta.maxPlayers) return `${meta.name} allows at most ${meta.maxPlayers} players.`;

  if (meta.maxTeamSize !== null && teamSizes.some((size) => size > meta.maxTeamSize!)) {
    return `${meta.name} is played individually — one player per team.`;
  }

  if (meta.requireEqualTeams && new Set(teamSizes).size > 1) {
    const target = describeEqualSplit(teamSizes);
    return `Teams must be the same size. ${target}`;
  }

  if (meta.allowedPlayerCounts && !meta.allowedPlayerCounts.includes(total)) {
    return `${total} players can't be split evenly for ${meta.name}. Allowed: ${meta.allowedPlayerCounts.join(", ")}.`;
  }

  return null;
}

/** "Move 1 player from Team 1 to Team 2." — actionable, not just a complaint. */
function describeEqualSplit(teamSizes: number[]): string {
  const biggest = teamSizes.indexOf(Math.max(...teamSizes));
  const smallest = teamSizes.indexOf(Math.min(...teamSizes));
  const gap = teamSizes[biggest]! - teamSizes[smallest]!;
  const players = Math.ceil(gap / 2);
  return `Move ${players} ${players === 1 ? "player" : "players"} from Team ${biggest + 1} to Team ${smallest + 1}.`;
}

/**
 * One-line, game-specific readout for the lobby (hand size, win condition, …).
 * The shell just carries the string — it doesn't know what's in it.
 */
export function describeRoster(gameId: string, teamSizes: number[]): string | null {
  if (gameId === "sequence") return describeSequenceRoster(teamSizes);
  return null;
}
