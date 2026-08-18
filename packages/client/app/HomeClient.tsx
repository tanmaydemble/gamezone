"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MAX_NAME_LENGTH, normalizeRoomCode, ROOM_CODE_LENGTH } from "@gamezone/shared";
import type { JoinResult } from "@gamezone/shared";
import { SERVER_URL } from "../lib/config";
import { loadName, saveIdentity, saveName } from "../lib/identity";
import { createSocket, request } from "../lib/socket";

export default function HomeClient() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState<"create" | "join" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(loadName());
  }, []);

  /** Rooms open on Sequence; the host can switch games inside the room. */
  async function createRoom() {
    const trimmed = name.trim();
    if (!trimmed) return setError("Enter a name first.");
    setBusy("create");
    setError(null);
    saveName(trimmed);

    const socket = createSocket();
    const res = await request<JoinResult>(socket, "room:create", { name: trimmed, gameId: "sequence" });
    socket.disconnect();

    if (!res.ok) {
      setError(res.error);
      setBusy(null);
      return;
    }
    // Persist credentials before navigating so the room page rejoins as this player.
    saveIdentity(res.value.room.code, { playerId: res.value.playerId, token: res.value.token });
    router.push(`/room/${res.value.room.code}`);
  }

  async function joinRoom() {
    const trimmed = name.trim();
    if (!trimmed) return setError("Enter a name first.");
    const code = normalizeRoomCode(joinCode);
    if (!code) return setError(`Room codes are ${ROOM_CODE_LENGTH} characters.`);

    setBusy("join");
    setError(null);
    saveName(trimmed);
    try {
      const res = await fetch(`${SERVER_URL}/api/rooms/${code}`);
      if (!res.ok) {
        setError("No room with that code.");
        setBusy(null);
        return;
      }
    } catch {
      setError("Can't reach the server.");
      setBusy(null);
      return;
    }
    router.push(`/room/${code}`);
  }

  return (
    <main className="shell narrow">
      <div className="hero">
        <h1>GameZone</h1>
      </div>

      {error && (
        <div className="notice" style={{ marginBottom: 14 }} role="alert">
          {error}
        </div>
      )}

      <section className="card stack">
        <input
          value={name}
          maxLength={MAX_NAME_LENGTH}
          placeholder="Your name"
          onChange={(e) => setName(e.target.value)}
        />
        <button className="primary" onClick={createRoom} disabled={busy !== null}>
          {busy === "create" ? "Creating…" : "Create room"}
        </button>

        <div className="divider">
          <span>or join</span>
        </div>

        <div className="row">
          <input
            className="code-input"
            value={joinCode}
            maxLength={ROOM_CODE_LENGTH + 2}
            placeholder="CODE"
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            onKeyDown={(e) => {
              if (e.key === "Enter") void joinRoom();
            }}
          />
          <button onClick={joinRoom} disabled={busy !== null}>
            {busy === "join" ? "…" : "Join"}
          </button>
        </div>
      </section>

      <p className="small muted" style={{ textAlign: "center", marginTop: 18 }}>
        <Link href="/table">See the Sequence board</Link>
      </p>
    </main>
  );
}
