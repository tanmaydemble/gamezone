/**
 * Shell-level types. Nothing in this file knows about Sequence (or Catan/Uno) —
 * the lobby/room/chat layer is deliberately game-agnostic. Game-specific shapes
 * live behind the `GameModule` contract in ./games.ts.
 */

export type PlayerId = string;
export type RoomCode = string;
export type TeamId = number;

export type RoomStatus = "lobby" | "in-game" | "finished";

/**
 * Room-level settings. Seat and team *counts* are not here: the roster is the
 * teams themselves, which players build by dragging each other around the lobby.
 */
export interface RoomConfig {
  gameId: string;
}

/** A team is an ordered list of members; chip color comes from team order. */
export interface TeamState {
  id: TeamId;
  memberIds: PlayerId[];
}

/** Server-side member record. `token` is a secret and is never sent to clients. */
export interface Member {
  id: PlayerId;
  name: string;
  token: string;
  connected: boolean;
  joinedAt: number;
}

/** Member as other clients are allowed to see them. */
export interface PublicMember {
  id: PlayerId;
  name: string;
  connected: boolean;
  /** null = unassigned (spectating in the lobby). */
  teamId: TeamId | null;
  /** Position in the alternating turn order, or null when unassigned. */
  seatIndex: number | null;
  isHost: boolean;
}

type ChatKind = "chat" | "system";

export interface ChatMessage {
  id: string;
  kind: ChatKind;
  authorId: PlayerId | null;
  authorName: string;
  body: string;
  at: number;
}

/** Authoritative room state. Lives only on the server. */
export interface RoomState {
  code: RoomCode;
  createdAt: number;
  hostId: PlayerId | null;
  status: RoomStatus;
  config: RoomConfig;
  members: Record<PlayerId, Member>;
  /** Ordered; array position drives chip color. Team ids stay stable. */
  teams: TeamState[];
  nextTeamId: number;
  chat: ChatMessage[];
  /**
   * The mounted game, opaque to the shell. `state` is only ever read/written by
   * the `GameModule` that produced it — the lobby layer just carries it around.
   */
  game: { moduleId: string; state: unknown } | null;
}

export interface TeamView {
  id: TeamId;
  label: string;
  /** Index into the client's chip palette (team 1 = blue, 2 = green, 3 = red). */
  colorIndex: number;
  members: PublicMember[];
  /** How many members this team can hold right now, given the game and team count. */
  capacity: number;
}

export interface SeatingSlot {
  playerId: PlayerId;
  name: string;
  teamId: TeamId;
  colorIndex: number;
}

/**
 * The per-client masked view of a room. Phase 2 hangs the masked *game* state off
 * `gameView`, which is why `getStateFor(playerId)` already shapes this per viewer.
 */
export interface RoomView {
  code: RoomCode;
  status: RoomStatus;
  config: RoomConfig;
  hostId: PlayerId | null;
  youId: PlayerId;
  teams: TeamView[];
  /** Members not on any team. They watch, and can be dragged onto a team. */
  spectators: PublicMember[];
  playerCount: number;
  canStart: boolean;
  startBlockedReason: string | null;
  canAddTeam: boolean;
  canRemoveTeam: boolean;
  /** One-line game-specific readout, e.g. "6 cards each · 2 sequences to win". */
  gameSummary: string | null;
  /** Masked game state from `GameModule.getStateFor(playerId)`; null in the lobby. */
  gameView: unknown | null;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
export const err = <T = never,>(error: string): Result<T> => ({ ok: false, error });

export const MAX_CHAT_HISTORY = 200;
export const MAX_CHAT_LENGTH = 500;
export const MAX_NAME_LENGTH = 20;
/** Grace period a disconnected player keeps their place before being dropped. */
export const DISCONNECT_GRACE_MS = 60_000;

/** Trims and clamps a display name; returns null when nothing usable is left. */
export function normalizeName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  return name.length > 0 ? name : null;
}

/** Trims and clamps a chat body; returns null when nothing usable is left. */
export function normalizeChatBody(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const body = raw.replace(/\s+/g, " ").trim().slice(0, MAX_CHAT_LENGTH);
  return body.length > 0 ? body : null;
}
