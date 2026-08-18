"use client";

import { io } from "socket.io-client";
import type { Socket } from "socket.io-client";
import type { Ack, ClientToServerEvents, ServerToClientEvents } from "@gamezone/shared";
import { SERVER_URL } from "./config";

export type ClientSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export function createSocket(): ClientSocket {
  return io(SERVER_URL, {
    transports: ["websocket", "polling"],
    reconnectionDelay: 500,
    reconnectionDelayMax: 4000,
  });
}

/**
 * Promise wrapper around socket.io acks. Every server handler answers with
 * `Ack<T>`, so the caller always gets a real error string rather than silence.
 */
export function request<T>(socket: ClientSocket, event: string, payload?: unknown): Promise<Ack<T>> {
  return new Promise((resolve) => {
    const timeout = setTimeout(() => resolve({ ok: false, error: "The server didn't respond." }), 8000);
    // Bound: socket.io's emit needs its `this`, and the generic event map makes
    // a directly-typed call awkward, so cast the bound function instead.
    const emit = socket.emit.bind(socket) as unknown as (e: string, ...args: unknown[]) => void;
    const done = (res: Ack<T>) => {
      clearTimeout(timeout);
      resolve(res ?? { ok: false, error: "Empty response from server." });
    };
    if (payload === undefined) emit(event, done);
    else emit(event, payload, done);
  });
}
