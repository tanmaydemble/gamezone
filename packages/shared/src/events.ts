import type { ChatMessage, PlayerId, RoomCode, RoomView, TeamId } from "./types";
import type { SequenceMove } from "./sequenceView";

/** Every ack-style call resolves to this so clients get real error strings back. */
export type Ack<T> = { ok: true; value: T } | { ok: false; error: string };

/** Identity handed back on create/join; the client persists it to survive reloads. */
export interface Credentials {
  playerId: PlayerId;
  /** Secret proving "I am that player" on reconnect. Never shown to other clients. */
  token: string;
}

export interface JoinResult extends Credentials {
  room: RoomView;
  chat: ChatMessage[];
}

interface CreateRoomPayload {
  name: string;
  gameId: string;
}

interface JoinRoomPayload {
  code: RoomCode;
  name: string;
  /** Present when rejoining a room this browser has already been in. */
  playerId?: PlayerId;
  token?: string;
  /** true = deliberately watch instead of being placed on a team. */
  asSpectator?: boolean;
}

/** The shell carries `move` opaquely — only the game module reads inside it. */
export interface GameMovePayload {
  move: SequenceMove;
}

export interface ConfigurePayload {
  gameId: string;
}

/** Drag-and-drop result: move a player onto a team, or off to the spectators. */
interface AssignPayload {
  playerId: PlayerId;
  /** null = unassigned / spectating. */
  teamId: TeamId | null;
  /** Insertion point within the target team; appended when omitted. */
  index?: number;
}

export interface ClientToServerEvents {
  "room:create": (payload: CreateRoomPayload, ack: (res: Ack<JoinResult>) => void) => void;
  "room:join": (payload: JoinRoomPayload, ack: (res: Ack<JoinResult>) => void) => void;
  "room:leave": (ack: (res: Ack<null>) => void) => void;
  /** Move any player (host) or yourself (anyone) between teams / spectators. */
  "room:assign": (payload: AssignPayload, ack: (res: Ack<null>) => void) => void;
  "room:addTeam": (ack: (res: Ack<null>) => void) => void;
  "room:removeTeam": (payload: { teamId: TeamId }, ack: (res: Ack<null>) => void) => void;
  "room:setName": (payload: { name: string }, ack: (res: Ack<null>) => void) => void;
  "room:configure": (payload: ConfigurePayload, ack: (res: Ack<null>) => void) => void;
  "room:start": (ack: (res: Ack<null>) => void) => void;
  /**
   * An intended game move. Typed as the union of every game's move shape; the
   * mounted module is what decides whether this one makes sense.
   */
  "game:move": (payload: GameMovePayload, ack: (res: Ack<null>) => void) => void;
  /** Host-only: put a finished (or stuck) table back in the lobby for a rematch. */
  "game:reset": (ack: (res: Ack<null>) => void) => void;
  "chat:send": (payload: { body: string }, ack: (res: Ack<null>) => void) => void;
}

export interface ServerToClientEvents {
  /** Full masked room snapshot. Sent per-socket, not broadcast verbatim. */
  "room:state": (room: RoomView) => void;
  "room:closed": (payload: { reason: string }) => void;
  "chat:message": (message: ChatMessage) => void;
}

/** Per-socket bookkeeping on the server. */
export interface SocketData {
  playerId: PlayerId | null;
  roomCode: RoomCode | null;
}
