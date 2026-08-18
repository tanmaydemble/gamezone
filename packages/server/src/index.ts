import { createServer } from "node:http";
import cors from "cors";
import express from "express";
import { Server } from "socket.io";
import { GAME_CATALOG, normalizeRoomCode } from "@gamezone/shared";
import { sequenceModule } from "./games/sequence/index.js";
import { isGameRegistered, registerGame } from "./games/registry.js";
import { getRoom, roomCount, startRoomSweeper } from "./rooms/roomStore.js";
import { memberCount, playerCount, teamSizes } from "./rooms/roomState.js";
import { registerSocketHandlers } from "./socket/handlers.js";
import type { GameServer } from "./socket/handlers.js";

const PORT = Number(process.env.PORT ?? 4000);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN ?? "http://localhost:3000";

const app = express();
app.use(cors({ origin: CLIENT_ORIGIN.split(",").map((o) => o.trim()) }));
app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({ ok: true, rooms: roomCount(), uptime: process.uptime() });
}); 

/** The lobby UI renders whatever this returns — it never hardcodes a game list. */
app.get("/api/games", (_req, res) => {
  res.json(
    GAME_CATALOG.map((meta) => ({ ...meta, playable: isGameRegistered(meta.id) })),
  );
});

/** Lets the join screen tell "wrong code" from "room is full" before connecting. */
app.get("/api/rooms/:code", (req, res) => {
  const code = normalizeRoomCode(req.params.code);
  if (!code) {
    res.status(400).json({ error: "Malformed room code." });
    return;
  }
  const room = getRoom(code);
  if (!room) {
    res.status(404).json({ error: "No room with that code." });
    return;
  }
  res.json({
    code: room.code,
    status: room.status,
    gameId: room.config.gameId,
    teamSizes: teamSizes(room),
    players: playerCount(room),
    members: memberCount(room),
  });
});

const httpServer = createServer(app);
const io: GameServer = new Server(httpServer, {
  cors: { origin: CLIENT_ORIGIN.split(",").map((o) => o.trim()) },
});

// The one place a concrete game is named: everything else resolves it by id.
registerGame(sequenceModule);

registerSocketHandlers(io);
startRoomSweeper();

httpServer.listen(PORT, () => {
  console.log(`[gamezone] server listening on http://localhost:${PORT}`);
  console.log(`[gamezone] accepting clients from ${CLIENT_ORIGIN}`);
});
