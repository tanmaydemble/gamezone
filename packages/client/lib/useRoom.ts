"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ChatMessage,
  ConfigurePayload,
  JoinResult,
  RoomView,
  SequenceMove,
  TeamId,
} from "@gamezone/shared";
import { clearIdentity, loadIdentity, loadName, saveIdentity, saveName } from "./identity";
import { createSocket, request } from "./socket";
import type { ClientSocket } from "./socket";

export type RoomPhase = "connecting" | "need-name" | "joining" | "joined" | "closed";

export interface UseRoom {
  phase: RoomPhase;
  room: RoomView | null;
  chat: ChatMessage[];
  /** Connection-level problem or a room we were ejected from. */
  fatal: string | null;
  /** Last rejected action, e.g. "That seat is taken." */
  notice: string | null;
  dismissNotice: () => void;
  connected: boolean;
  join: (name: string) => Promise<void>;
  /** Drag-and-drop result: move a player onto a team, or off to the spectators. */
  assign: (playerId: string, teamId: TeamId | null, index?: number) => Promise<void>;
  addTeam: () => Promise<void>;
  removeTeam: (teamId: TeamId) => Promise<void>;
  rename: (name: string) => Promise<void>;
  configure: (payload: ConfigurePayload) => Promise<void>;
  start: () => Promise<void>;
  /** Proposes a move. The server validates it and pushes the new state to everyone. */
  move: (move: SequenceMove) => Promise<void>;
  /** Host-only: put a finished table back in the lobby for a rematch. */
  resetGame: () => Promise<void>;
  sendChat: (body: string) => Promise<void>;
  leave: () => Promise<void>;
}

/**
 * Owns the socket for one room: joins on connect, re-joins automatically after a
 * drop, and keeps the authoritative snapshot the server pushes. It never derives
 * room state locally — every change arrives as a fresh `room:state`.
 */
export function useRoom(code: string): UseRoom {
  const [phase, setPhase] = useState<RoomPhase>("connecting");
  const [room, setRoom] = useState<RoomView | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [fatal, setFatal] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);

  const socketRef = useRef<ClientSocket | null>(null);
  const nameRef = useRef<string>("");

  const applyJoin = useCallback(
    (result: JoinResult) => {
      saveIdentity(code, { playerId: result.playerId, token: result.token });
      setRoom(result.room);
      setChat(result.chat);
      setPhase("joined");
    },
    [code],
  );

  const attemptJoin = useCallback(
    async (socket: ClientSocket, name: string) => {
      const identity = loadIdentity(code);
      setPhase("joining");
      const res = await request<JoinResult>(socket, "room:join", {
        code,
        name,
        ...(identity ?? {}),
      });

      if (res.ok) {
        applyJoin(res.value);
        return;
      }
      // A stale identity (server restarted, room swept) should not trap the user.
      if (identity) {
        clearIdentity(code);
        const retry = await request<JoinResult>(socket, "room:join", { code, name });
        if (retry.ok) {
          applyJoin(retry.value);
          return;
        }
        setFatal(retry.error);
      } else {
        setFatal(res.error);
      }
      setPhase("closed");
    },
    [applyJoin, code],
  );

  useEffect(() => {
    const socket = createSocket();
    socketRef.current = socket;
    let cancelled = false;

    socket.on("connect", () => {
      if (cancelled) return;
      setConnected(true);
      const stored = nameRef.current || loadName();
      if (stored) {
        nameRef.current = stored;
        void attemptJoin(socket, stored);
      } else {
        setPhase("need-name");
      }
    });

    socket.on("disconnect", () => {
      if (!cancelled) setConnected(false);
    });

    socket.on("connect_error", () => {
      if (cancelled) return;
      setConnected(false);
      setNotice("Can't reach the server — retrying.");
    });

    socket.on("room:state", (next) => {
      if (!cancelled) setRoom(next);
    });

    socket.on("chat:message", (message) => {
      if (cancelled) return;
      setChat((current) =>
        current.some((m) => m.id === message.id) ? current : [...current, message],
      );
    });

    socket.on("room:closed", ({ reason }) => {
      if (cancelled) return;
      clearIdentity(code);
      setFatal(reason);
      setPhase("closed");
      socket.disconnect();
    });

    return () => {
      cancelled = true;
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [attemptJoin, code]);

  /** Fires an action and surfaces the server's rejection reason, if any. */
  const act = useCallback(async (event: string, payload?: unknown) => {
    const socket = socketRef.current;
    if (!socket) return;
    const res = await request<unknown>(socket, event, payload);
    setNotice(res.ok ? null : res.error);
  }, []);

  const join = useCallback(
    async (name: string) => {
      const socket = socketRef.current;
      if (!socket) return;
      nameRef.current = name;
      saveName(name);
      await attemptJoin(socket, name);
    },
    [attemptJoin],
  );

  return {
    phase,
    room,
    chat,
    fatal,
    notice,
    connected,
    dismissNotice: useCallback(() => setNotice(null), []),
    join,
    assign: useCallback(
      (playerId: string, teamId: TeamId | null, index?: number) =>
        act("room:assign", { playerId, teamId, index }),
      [act],
    ),
    addTeam: useCallback(() => act("room:addTeam"), [act]),
    removeTeam: useCallback((teamId: TeamId) => act("room:removeTeam", { teamId }), [act]),
    rename: useCallback(
      async (name: string) => {
        nameRef.current = name;
        saveName(name);
        await act("room:setName", { name });
      },
      [act],
    ),
    configure: useCallback((payload: ConfigurePayload) => act("room:configure", payload), [act]),
    start: useCallback(() => act("room:start"), [act]),
    move: useCallback((move: SequenceMove) => act("game:move", { move }), [act]),
    resetGame: useCallback(() => act("game:reset"), [act]),
    sendChat: useCallback((body: string) => act("chat:send", { body }), [act]),
    leave: useCallback(async () => {
      await act("room:leave");
      clearIdentity(code);
    }, [act, code]),
  };
}
