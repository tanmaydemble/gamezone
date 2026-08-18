"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GAME_CATALOG, findGameMeta, MAX_NAME_LENGTH } from "@gamezone/shared";
import type { ChatMessage, RoomView, SequenceGameView } from "@gamezone/shared";
import Chat from "../../../components/Chat";
import NamePrompt from "../../../components/NamePrompt";
import TeamBoard from "../../../components/TeamBoard";
import SequenceTable from "../../../components/sequence/SequenceTable";
import { useRoom } from "../../../lib/useRoom";

export default function RoomClient({ code }: { code: string }) {
  const router = useRouter();
  const room = useRoom(code);

  if (room.phase === "need-name") {
    return <NamePrompt code={code} onSubmit={(name) => void room.join(name)} />;
  }

  if (room.phase === "closed" || (room.fatal && !room.room)) {
    return (
      <main className="shell">
        <div className="card stack" style={{ maxWidth: 460, margin: "80px auto" }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>Can&apos;t join room {code}</h1>
          <p className="muted" style={{ margin: 0 }}>{room.fatal ?? "This room is no longer available."}</p>
          <Link href="/">
            <button className="primary">Back to lobby</button>
          </Link>
        </div>
      </main>
    );
  }

  if (!room.room) {
    return (
      <main className="shell">
        <p className="muted" style={{ marginTop: 80, textAlign: "center" }}>Connecting to {code}…</p>
      </main>
    );
  }

  const view = room.room;
  const isHost = view.hostId === view.youId;

  // Once a game is mounted the table takes the whole screen. The room layer still
  // owns presence and the room-level controls, which it passes in as props.
  if (view.status !== "lobby" && view.gameView) {
    return (
      <SequenceTable
        view={view.gameView as SequenceGameView}
        offlineIds={offlinePlayerIds(view)}
        onMove={(move) => void room.move({ type: "play", card: move.card, cell: move.cell })}
        onDiscard={(card) => void room.move({ type: "discard", card })}
        controls={
          <TableControls
            view={view}
            isHost={isHost}
            connected={room.connected}
            notice={room.notice}
            chat={room.chat}
            onSend={(body) => void room.sendChat(body)}
            onReset={() => void room.resetGame()}
            onLeave={async () => {
              await room.leave();
              router.push("/");
            }}
          />
        }
      />
    );
  }

  return (
    <main className="shell">
      <header className="room-header">
        <div className="stack" style={{ gap: 4 }}>
          <div className="room-code">{view.code}</div>
          <div className="row small muted" style={{ flexWrap: "wrap", gap: 8 }}>
            {isHost ? (
              <select
                className="inline-select"
                value={view.config.gameId}
                onChange={(e) => void room.configure({ gameId: e.target.value })}
              >
                {GAME_CATALOG.map((game) => (
                  <option key={game.id} value={game.id}>{game.name}</option>
                ))}
              </select>
            ) : (
              <span>{findGameMeta(view.config.gameId)?.name ?? view.config.gameId}</span>
            )}
            <span>·</span>
            <span>
              {view.playerCount} {view.playerCount === 1 ? "player" : "players"} in {view.teams.length} teams
            </span>
            <span>·</span>
            <YourName view={view} onRename={(name) => void room.rename(name)} />
          </div>
        </div>

        <div className="row">
          <InviteButton code={view.code} />
          <button
            className="ghost"
            onClick={async () => {
              await room.leave();
              router.push("/");
            }}
          >
            Leave
          </button>
        </div>
      </header>

      {(!room.connected || room.notice) && (
        <div className="notice spread" style={{ marginBottom: 14 }}>
          <span>{room.connected ? room.notice : "Reconnecting…"}</span>
          {room.notice && room.connected && (
            <button className="icon" onClick={room.dismissNotice}>×</button>
          )}
        </div>
      )}

      <div className="room-grid">
        <section className="card stack">
          <TeamBoard
            room={view}
            onAssign={(playerId, teamId, index) => void room.assign(playerId, teamId, index)}
            onAddTeam={() => void room.addTeam()}
            onRemoveTeam={(teamId) => void room.removeTeam(teamId)}
          />

          <div className="spread start-row">
            <span className={view.canStart ? "small muted" : "small warn"}>
              {view.canStart ? view.gameSummary : view.startBlockedReason}
            </span>
            <button className="primary" disabled={!isHost || !view.canStart} onClick={() => void room.start()}>
              {isHost ? "Start" : "Host starts"}
            </button>
          </div>
        </section>

        <Chat
          messages={room.chat}
          youId={view.youId}
          onSend={(body) => void room.sendChat(body)}
          disabled={!room.connected}
        />
      </div>
    </main>
  );
}

/** Players the room says are away — the game state deliberately doesn't know. */
function offlinePlayerIds(view: RoomView): string[] {
  return view.teams
    .flatMap((team) => team.members)
    .filter((member) => !member.connected)
    .map((member) => member.id);
}

/**
 * Room-level controls for the table: the code, a chat drawer, leaving, and the
 * host's rematch button. None of this is game state, which is why it lives here
 * and is handed to `SequenceTable` as a slot.
 */
function TableControls({
  view,
  isHost,
  connected,
  notice,
  chat,
  onSend,
  onReset,
  onLeave,
}: {
  view: RoomView;
  isHost: boolean;
  connected: boolean;
  notice: string | null;
  chat: ChatMessage[];
  onSend: (body: string) => void;
  onReset: () => void;
  onLeave: () => void;
}) {
  const [chatOpen, setChatOpen] = useState(false);
  const unread = chat.length;

  return (
    <>
      <span className="table-code" title="Room code">{view.code}</span>
      {isHost && view.status === "finished" && (
        <button className="primary tiny" onClick={onReset}>Play again</button>
      )}
      {isHost && view.status === "in-game" && (
        <button className="tiny ghost" onClick={onReset} title="Send everyone back to the lobby">
          End game
        </button>
      )}
      <button className="tiny ghost" onClick={() => setChatOpen((open) => !open)}>
        Chat {unread > 0 && <span className="muted">{unread}</span>}
      </button>
      <button className="tiny ghost" onClick={onLeave}>Leave</button>

      {!connected && <span className="warn">Reconnecting…</span>}
      {notice && <span className="warn">{notice}</span>}

      {chatOpen && (
        <div className="chat-drawer">
          <div className="spread" style={{ padding: "8px 10px 0" }}>
            <strong className="small">Table chat</strong>
            <button className="icon" onClick={() => setChatOpen(false)}>×</button>
          </div>
          <Chat messages={chat} youId={view.youId} onSend={onSend} disabled={!connected} />
        </div>
      )}
    </>
  );
}

/** Your own name, editable in place — no settings panel for one field. */
function YourName({ view, onRename }: { view: RoomView; onRename: (name: string) => void }) {
  const you =
    view.teams.flatMap((team) => team.members).find((member) => member.id === view.youId) ??
    view.spectators.find((member) => member.id === view.youId);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  if (!you) return null;

  if (!editing) {
    return (
      <button
        className="linkish"
        onClick={() => {
          setDraft(you.name);
          setEditing(true);
        }}
      >
        you are {you.name}
      </button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = draft.trim();
        if (trimmed && trimmed !== you.name) onRename(trimmed);
        setEditing(false);
      }}
    >
      <input
        className="inline-input"
        autoFocus
        maxLength={MAX_NAME_LENGTH}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => setEditing(false)}
      />
    </form>
  );
}

function InviteButton({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <button
      className="primary"
      onClick={async () => {
        const url = `${window.location.origin}/room/${code}`;
        try {
          await navigator.clipboard.writeText(url);
          setCopied(true);
        } catch {
          window.prompt("Copy this invite link:", url);
        }
      }}
    >
      {copied ? "Copied" : "Copy invite link"}
    </button>
  );
}
