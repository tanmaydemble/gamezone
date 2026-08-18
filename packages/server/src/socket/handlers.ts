import { randomUUID } from "node:crypto";
import type { Server, Socket } from "socket.io";
import {
  DISCONNECT_GRACE_MS,
  findGameMeta,
  normalizeChatBody,
  normalizeName,
  normalizeRoomCode,
} from "@gamezone/shared";
import type {
  Ack,
  ChatMessage,
  ClientToServerEvents,
  GamePlayer,
  JoinResult,
  PlayerId,
  RoomState,
  ServerToClientEvents,
  SocketData,
} from "@gamezone/shared";
import { getGameModule, isGameRegistered } from "../games/registry.js";
import { playerMessage, systemMessage } from "../rooms/chat.js";
import {
  addMember,
  addTeam,
  appendChat,
  assignMember,
  configureRoom,
  removeMember,
  removeTeam,
  renameMember,
  seatingOrder,
  setConnected,
  setStatus,
  startBlockedReason,
  teamIdOf,
  toRoomView,
} from "../rooms/roomState.js";
import {
  createRoomInStore,
  dropRoomIfEmpty,
  getRoom,
  putRoom,
} from "../rooms/roomStore.js";

type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;
export type GameServer = Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

const MIN_CHAT_INTERVAL_MS = 300;

/** Pending "player dropped and never came back" removals, keyed by room+player. */
const graceTimers = new Map<string, NodeJS.Timeout>();
const lastChatAt = new WeakMap<GameSocket, number>();

export function registerSocketHandlers(io: GameServer): void {
  io.on("connection", (socket) => {
    socket.data.playerId = null;
    socket.data.roomCode = null;

    socket.on("room:create", (payload, ack) => {
      guard(ack, () => {
        const name = normalizeName(payload?.name);
        if (!name) return fail("Pick a display name first.");
        if (!findGameMeta(payload?.gameId ?? "")) return fail("Unknown game.");

        const room = createRoomInStore({ gameId: payload.gameId });
        return attach(io, socket, room.code, { name });
      });
    });

    socket.on("room:join", (payload, ack) => {
      guard(ack, () => {
        const code = normalizeRoomCode(payload?.code);
        if (!code) return fail("That room code doesn't look right.");
        const name = normalizeName(payload?.name);
        if (!name) return fail("Pick a display name first.");
        if (!getRoom(code)) return fail("No room with that code — check it and try again.");

        return attach(io, socket, code, {
          name,
          playerId: payload?.playerId,
          token: payload?.token,
          asSpectator: payload?.asSpectator === true,
        });
      });
    });

    socket.on("room:leave", (ack) => {
      guard(ack, () => {
        const ctx = context(socket);
        if (!ctx) return fail("You are not in a room.");
        if (ctx.room.status === "lobby") {
          departRoom(io, ctx.room, ctx.playerId, "left the room");
        } else {
          // Mid-game a seat holds the player's hand, so leaving can't vacate it —
          // otherwise the table would be stuck waiting on a turn nobody owns.
          holdSeat(io, ctx.room, ctx.playerId);
        }
        socket.leave(ctx.room.code);
        socket.data.playerId = null;
        socket.data.roomCode = null;
        return { ok: true as const, value: null };
      });
    });

    // The drag-and-drop endpoint: you can always move yourself, the host can
    // move anyone.
    socket.on("room:assign", (payload, ack) => {
      mutate(
        io,
        socket,
        ack,
        (room, playerId) => {
          const target = payload?.playerId ?? playerId;
          if (target !== playerId && room.hostId !== playerId) {
            return fail("Only the host can move other players.");
          }
          const teamId = payload?.teamId ?? null;
          return assignMember(room, target, teamId, payload?.index);
        },
        {
          notify: (after, playerId, before) => {
            const target = payload?.playerId ?? playerId;
            const from = teamIdOf(before, target);
            const to = teamIdOf(after, target);
            if (from === to) return null;
            const name = after.members[target]?.name ?? "someone";
            return to === null
              ? `${name} moved to the spectators`
              : `${name} joined ${labelFor(after, to)}`;
          },
        },
      );
    });

    socket.on("room:addTeam", (ack) => {
      mutate(io, socket, ack, (room, playerId) => hostOnly(room, playerId) ?? addTeam(room), {
        notify: (after) => `${labelFor(after, after.teams[after.teams.length - 1]?.id ?? 0)} added`,
      });
    });

    socket.on("room:removeTeam", (payload, ack) => {
      mutate(
        io,
        socket,
        ack,
        (room, playerId) => {
          const denied = hostOnly(room, playerId);
          if (denied) return denied;
          if (typeof payload?.teamId !== "number") return fail("That team does not exist.");
          return removeTeam(room, payload.teamId);
        },
        { notify: () => "A team was removed — its players are spectating." },
      );
    });

    socket.on("room:setName", (payload, ack) => {
      mutate(io, socket, ack, (room, playerId) => renameMember(room, playerId, payload?.name), {
        notify: (after, playerId, before) => {
          const now = after.members[playerId]?.name;
          const previous = before.members[playerId]?.name;
          return now && previous && now !== previous ? `${previous} is now ${now}` : null;
        },
      });
    });

    socket.on("room:configure", (payload, ack) => {
      mutate(
        io,
        socket,
        ack,
        (room, playerId) => {
          const denied = hostOnly(room, playerId);
          if (denied) return denied;
          const meta = findGameMeta(payload?.gameId ?? "");
          if (!meta) return fail("Unknown game.");
          return configureRoom(room, { gameId: meta.id });
        },
        {
          notify: (after, _playerId, before) =>
            before.config.gameId === after.config.gameId
              ? null
              : `Game set to ${findGameMeta(after.config.gameId)?.name ?? after.config.gameId}`,
        },
      );
    });

    socket.on("room:start", (ack) => {
      guard(ack, () => {
        const ctx = context(socket);
        if (!ctx) return fail("You are not in a room.");
        if (ctx.room.hostId !== ctx.playerId) return fail("Only the host can start the game.");

        const moduleRegistered = isGameRegistered(ctx.room.config.gameId);
        const blocked = startBlockedReason(ctx.room, { moduleRegistered });
        if (blocked) return fail(blocked);

        const module = getGameModule(ctx.room.config.gameId);
        if (!module) return fail("That game isn't implemented yet.");

        // Turn order is the interleaved seating order, so teammates alternate.
        const players: GamePlayer[] = seatingOrder(ctx.room).map((slot, seatIndex) => ({
          id: slot.playerId,
          name: slot.name,
          seatIndex,
          teamId: slot.teamId,
        }));

        const created = module.createGame(players, {
          teamIds: ctx.room.teams.map((team) => team.id),
          // Entropy belongs out here: the module shuffles from the seed, so the
          // same seed always deals the same game and the rules stay replayable.
          options: { seed: randomUUID() },
        });
        if (!created.ok) return fail(created.error);

        const started = setStatus(
          { ...ctx.room, game: { moduleId: module.meta.id, state: created.value } },
          "in-game",
        );
        putRoom(appendChat(started, systemMessage(`${module.meta.name} started.`)));
        broadcastRoom(io, ctx.room.code);
        return { ok: true as const, value: null };
      });
    });

    /**
     * The whole gameplay surface: one intent in, a fresh masked snapshot out to
     * everyone. The shell doesn't know what a Sequence move is — it hands the
     * payload to whichever module is mounted and trusts its verdict.
     */
    socket.on("game:move", (payload, ack) => {
      mutate(
        io,
        socket,
        ack,
        (room, playerId) => {
          if (room.status !== "in-game" || !room.game) return fail("No game is running.");
          const module = getGameModule(room.game.moduleId);
          if (!module) return fail("That game isn't available on this server.");

          const applied = module.applyMove(room.game.state, playerId, payload?.move);
          if (!applied.ok) return fail(applied.error);

          const played: RoomState = { ...room, game: { ...room.game, state: applied.value } };
          const outcome = module.checkWin(applied.value);
          return { ok: true, value: outcome.done ? setStatus(played, "finished") : played };
        },
        { notify: (after, _playerId, before) => finishNotice(before, after) },
      );
    });

    socket.on("game:reset", (ack) => {
      mutate(
        io,
        socket,
        ack,
        (room, playerId) => {
          const denied = hostOnly(room, playerId);
          if (denied) return denied;
          if (room.status === "lobby") return fail("You're already in the lobby.");
          return { ok: true, value: setStatus({ ...room, game: null }, "lobby") };
        },
        { notify: () => "Back to the lobby — set up the next game." },
      );
    });

    socket.on("chat:send", (payload, ack) => {
      guard(ack, () => {
        const ctx = context(socket);
        if (!ctx) return fail("You are not in a room.");
        const body = normalizeChatBody(payload?.body);
        if (!body) return fail("Nothing to send.");

        const now = Date.now();
        if (now - (lastChatAt.get(socket) ?? 0) < MIN_CHAT_INTERVAL_MS) {
          return fail("Slow down a little.");
        }
        lastChatAt.set(socket, now);

        const name = ctx.room.members[ctx.playerId]?.name ?? "player";
        pushChat(io, ctx.room, playerMessage(ctx.playerId, name, body));
        return { ok: true as const, value: null };
      });
    });

    socket.on("disconnect", () => {
      const ctx = context(socket);
      if (!ctx) return;

      const updated = setConnected(ctx.room, ctx.playerId, false);
      if (updated.ok) {
        putRoom(updated.value);
        broadcastRoom(io, ctx.room.code);
      }
      // Hold their place briefly: a page reload shouldn't cost you your team.
      scheduleRemoval(io, ctx.room.code, ctx.playerId);
    });
  });
}

/* ------------------------------------------------------------------ helpers */

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

function hostOnly(room: RoomState, playerId: PlayerId): { ok: false; error: string } | null {
  return room.hostId === playerId ? null : fail("Only the host can change the table.");
}

/** Team labels are positional, so they're derived rather than stored. */
function labelFor(room: RoomState, teamId: number): string {
  const index = room.teams.findIndex((team) => team.id === teamId);
  return index === -1 ? "a team" : `Team ${index + 1}`;
}

/** Turns a thrown error into an ack failure instead of killing the connection. */
function guard<T>(ack: unknown, run: () => Ack<T>): void {
  let res: Ack<T>;
  try {
    res = run();
  } catch (error) {
    console.error("[socket] handler failed:", error);
    res = { ok: false, error: "Something went wrong on the server." };
  }
  if (typeof ack === "function") (ack as (r: Ack<T>) => void)(res);
}

function context(socket: GameSocket): { room: RoomState; playerId: PlayerId } | null {
  const { playerId, roomCode } = socket.data;
  if (!playerId || !roomCode) return null;
  const room = getRoom(roomCode);
  if (!room || !room.members[playerId]) return null;
  return { room, playerId };
}

/** Applies a pure transition, persists it, broadcasts, and optionally posts a notice. */
function mutate(
  io: GameServer,
  socket: GameSocket,
  ack: unknown,
  transition: (room: RoomState, playerId: PlayerId) => Ack<RoomState>,
  opts?: { notify?: (after: RoomState, playerId: PlayerId, before: RoomState) => string | null },
): void {
  guard<null>(ack, () => {
    const ctx = context(socket);
    if (!ctx) return fail("You are not in a room.");

    const result = transition(ctx.room, ctx.playerId);
    if (!result.ok) return fail(result.error);

    let next = putRoom(result.value);
    const notice = opts?.notify?.(next, ctx.playerId, ctx.room);
    if (notice) next = putRoom(appendChat(next, systemMessage(notice)));

    broadcastRoom(io, next.code);
    if (notice) io.to(next.code).emit("chat:message", next.chat[next.chat.length - 1] as ChatMessage);
    return { ok: true, value: null };
  });
}

interface AttachArgs {
  name: string;
  playerId?: PlayerId;
  token?: string;
  asSpectator?: boolean;
}

/**
 * Puts this socket into a room, either as a brand-new member or by reclaiming an
 * existing identity (`playerId` + `token`) after a reload/disconnect.
 */
function attach(io: GameServer, socket: GameSocket, code: string, args: AttachArgs): Ack<JoinResult> {
  const room = getRoom(code);
  if (!room) return fail("That room no longer exists.");

  const existing = args.playerId ? room.members[args.playerId] : undefined;
  let playerId: PlayerId;
  let token: string;
  let next: RoomState;
  let notice: string;

  if (existing) {
    if (!args.token || existing.token !== args.token) {
      return fail("Couldn't verify that seat. Join as a new player instead.");
    }
    playerId = existing.id;
    token = existing.token;
    const reconnected = setConnected(room, playerId, true);
    if (!reconnected.ok) return fail(reconnected.error);
    const renamed = renameMember(reconnected.value, playerId, args.name);
    next = renamed.ok ? renamed.value : reconnected.value;
    notice = `${next.members[playerId]?.name} reconnected`;
  } else {
    if (args.playerId) return fail("That seat is gone. Join as a new player instead.");
    playerId = randomUUID();
    token = randomUUID();
    const added = addMember(room, {
      id: playerId,
      name: args.name,
      token,
      at: Date.now(),
      asSpectator: args.asSpectator ?? room.status !== "lobby",
    });
    if (!added.ok) return fail(added.error);
    next = added.value;
    notice = `${next.members[playerId]?.name} joined`;
  }

  clearRemoval(code, playerId);

  // Drop any older socket for the same identity (second tab, stale connection).
  for (const other of io.sockets.sockets.values()) {
    const s = other as GameSocket;
    if (s.id !== socket.id && s.data.playerId === playerId) {
      s.emit("room:closed", { reason: "You opened this room in another tab." });
      s.leave(code);
      s.data.playerId = null;
      s.data.roomCode = null;
      s.disconnect(true);
    }
  }

  socket.data.playerId = playerId;
  socket.data.roomCode = code;
  socket.join(code);

  const message = systemMessage(notice);
  const saved = putRoom(appendChat(next, message));
  broadcastRoom(io, code);
  io.to(code).emit("chat:message", message);

  return {
    ok: true,
    value: { playerId, token, room: viewFor(saved, playerId), chat: saved.chat },
  };
}

/**
 * "Team 2 wins." — posted the moment a move ends the game, so the result lands in
 * the chat log as well as on the board.
 */
function finishNotice(before: RoomState, after: RoomState): string | null {
  if (before.status === after.status || after.status !== "finished" || !after.game) return null;
  const module = getGameModule(after.game.moduleId);
  if (!module) return null;

  const outcome = module.checkWin(after.game.state);
  if (!outcome.done) return null;
  return outcome.winningTeamId === null
    ? "Nobody can move — the game is a draw."
    : `${labelFor(after, outcome.winningTeamId)} wins!`;
}

/** Marks a mid-game player away without giving up their seat or their hand. */
function holdSeat(io: GameServer, room: RoomState, playerId: PlayerId): void {
  const updated = setConnected(room, playerId, false);
  if (!updated.ok) return;
  const name = room.members[playerId]?.name ?? "someone";
  const message = systemMessage(`${name} stepped away — their seat is held.`);
  putRoom(appendChat(updated.value, message));
  broadcastRoom(io, room.code);
  io.to(room.code).emit("chat:message", message);
}

function departRoom(io: GameServer, room: RoomState, playerId: PlayerId, verb: string): void {
  const name = room.members[playerId]?.name ?? "someone";
  const removed = removeMember(room, playerId);
  if (!removed.ok) return;

  clearRemoval(room.code, playerId);
  const message = systemMessage(`${name} ${verb}`);
  putRoom(appendChat(removed.value, message));

  if (dropRoomIfEmpty(room.code)) return;
  broadcastRoom(io, room.code);
  io.to(room.code).emit("chat:message", message);
}

function scheduleRemoval(io: GameServer, code: string, playerId: PlayerId): void {
  clearRemoval(code, playerId);
  const timer = setTimeout(() => {
    graceTimers.delete(graceKey(code, playerId));
    const room = getRoom(code);
    const member = room?.members[playerId];
    if (!room || !member || member.connected) return;
    // Only lobby seats are released. A game in progress holds every seat until
    // the host resets the table, so a dropped player can always come back to it.
    if (room.status !== "lobby") return;
    departRoom(io, room, playerId, "left the room");
  }, DISCONNECT_GRACE_MS);
  timer.unref();
  graceTimers.set(graceKey(code, playerId), timer);
}

function clearRemoval(code: string, playerId: PlayerId): void {
  const key = graceKey(code, playerId);
  const timer = graceTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    graceTimers.delete(key);
  }
}

function graceKey(code: string, playerId: PlayerId): string {
  return `${code}:${playerId}`;
}

function pushChat(io: GameServer, room: RoomState, message: ChatMessage): void {
  putRoom(appendChat(room, message));
  io.to(room.code).emit("chat:message", message);
}

function viewFor(room: RoomState, playerId: PlayerId) {
  const module = getGameModule(room.config.gameId);
  const gameView =
    module && room.game && room.game.moduleId === module.meta.id
      ? module.getStateFor(room.game.state, playerId)
      : null;
  return toRoomView(room, playerId, { moduleRegistered: module !== undefined, gameView });
}

/**
 * Every socket gets its own masked snapshot — this is where the "no player ever
 * receives another player's hand" guarantee is enforced at the transport edge.
 */
function broadcastRoom(io: GameServer, code: string): void {
  const room = getRoom(code);
  if (!room) return;
  for (const other of io.sockets.sockets.values()) {
    const s = other as GameSocket;
    if (s.data.roomCode !== code || !s.data.playerId) continue;
    if (!room.members[s.data.playerId]) continue;
    s.emit("room:state", viewFor(room, s.data.playerId));
  }
}
