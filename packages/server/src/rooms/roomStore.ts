/**
 * In-memory room registry. This is the only stateful, impure part of the room
 * layer — swapping it for Redis/Postgres later means reimplementing this file
 * and nothing else, because all the rules live in ./roomState.ts.
 */
import { generateRoomCode } from "@gamezone/shared";
import type { RoomConfig, RoomState } from "@gamezone/shared";
import { createRoom, memberCount } from "./roomState.js";

const rooms = new Map<string, RoomState>();

/** Rooms nobody has touched in this long are swept away. */
const ROOM_TTL_MS = 6 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 10 * 60 * 1000;

export function createRoomInStore(config: RoomConfig, at: number = Date.now()): RoomState {
  const code = allocateCode();
  const room = createRoom({ code, config, at });
  rooms.set(code, room);
  return room;
}

export function getRoom(code: string): RoomState | undefined {
  return rooms.get(code);
}

export function putRoom(room: RoomState): RoomState {
  rooms.set(room.code, room);
  return room;
}

/** Drops a room once the last member has left, so codes don't leak forever. */
export function dropRoomIfEmpty(code: string): boolean {
  const room = rooms.get(code);
  if (room && memberCount(room) === 0) {
    rooms.delete(code);
    return true;
  }
  return false;
}

export function roomCount(): number {
  return rooms.size;
}

function allocateCode(): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    const code = generateRoomCode();
    if (!rooms.has(code)) return code;
  }
  throw new Error("Could not allocate a free room code.");
}

export function startRoomSweeper(): NodeJS.Timeout {
  const timer = setInterval(() => {
    const cutoff = Date.now() - ROOM_TTL_MS;
    for (const [code, room] of rooms) {
      const lastActivity = room.chat.at(-1)?.at ?? room.createdAt;
      if (memberCount(room) === 0 || lastActivity < cutoff) rooms.delete(code);
    }
  }, SWEEP_INTERVAL_MS);
  timer.unref();
  return timer;
}
