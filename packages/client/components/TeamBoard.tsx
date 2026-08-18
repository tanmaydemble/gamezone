"use client";

import { useEffect, useRef, useState } from "react";
import type { PublicMember, RoomView, TeamId } from "@gamezone/shared";
import { teamColor } from "../lib/config";

interface DropTarget {
  teamId: TeamId | null;
  index?: number;
  key: string;
}

interface Drag {
  id: string;
  name: string;
  colorIndex: number | null;
  x: number;
  y: number;
}

/**
 * The roster: drag players between teams, or onto the spectator strip.
 *
 * Pointer events (not HTML5 drag-and-drop) so the same code path works with a
 * mouse, a finger and a stylus. Drop targets are found by hit-testing whatever
 * is under the pointer, which keeps the drop logic in one place.
 */
export default function TeamBoard({
  room,
  onAssign,
  onAddTeam,
  onRemoveTeam,
}: {
  room: RoomView;
  onAssign: (playerId: string, teamId: TeamId | null, index?: number) => void;
  onAddTeam: () => void;
  onRemoveTeam: (teamId: TeamId) => void;
}) {
  const isHost = room.hostId === room.youId;
  const canMove = (playerId: string) => isHost || playerId === room.youId;

  const [drag, setDrag] = useState<Drag | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);

  const pressRef = useRef<Drag | null>(null);
  const movedRef = useRef(false);
  const targetRef = useRef<DropTarget | null>(null);
  const assignRef = useRef(onAssign);
  assignRef.current = onAssign;

  useEffect(() => {
    function onMove(e: PointerEvent) {
      const press = pressRef.current;
      if (!press) return;
      // A few pixels of slop so a stray click isn't a drag.
      if (!movedRef.current && Math.hypot(e.clientX - press.x, e.clientY - press.y) < 5) return;
      movedRef.current = true;
      e.preventDefault();

      setDrag({ ...press, x: e.clientX, y: e.clientY });
      const found = hitTest(e.clientX, e.clientY);
      targetRef.current = found;
      setTarget(found);
    }

    function onUp() {
      const press = pressRef.current;
      const dropped = targetRef.current;
      const dragged = movedRef.current;
      pressRef.current = null;
      movedRef.current = false;
      targetRef.current = null;
      setDrag(null);
      setTarget(null);
      if (dragged && press && dropped) assignRef.current(press.id, dropped.teamId, dropped.index);
    }

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  function memberCard(member: PublicMember, index: number, colorIndex: number | null) {
    const movable = canMove(member.id);
    const inserting = target?.key === memberKey(member.teamId, index);
    return (
      <li
        key={member.id}
        className={[
          "member",
          member.id === room.youId ? "you" : "",
          drag?.id === member.id ? "held" : "",
          movable ? "movable" : "",
          inserting ? "insert" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        data-drop="member"
        data-team={member.teamId ?? ""}
        data-index={index}
        onPointerDown={(e) => {
          if (!movable || e.button !== 0) return;
          pressRef.current = { id: member.id, name: member.name, colorIndex, x: e.clientX, y: e.clientY };
        }}
      >
        <span className="chip" style={{ background: teamColor(colorIndex) }} />
        <span className="member-name">{member.name}</span>
        {member.seatIndex !== null && <span className="turn-badge">{member.seatIndex + 1}</span>}
        {!member.connected && <span className="small away">away</span>}
      </li>
    );
  }

  return (
    <>
      <div className="team-board">
        {room.teams.map((team) => (
          <div
            key={team.id}
            className={[
              "team-col",
              target?.teamId === team.id ? "over" : "",
              team.members.length >= team.capacity ? "full" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{ borderTopColor: teamColor(team.colorIndex) }}
            data-drop="team"
            data-team={team.id}
          >
            <div className="team-head">
              <strong className="small">{team.label}</strong>
              <span className="row" style={{ gap: 6 }}>
                <span className="muted small">
                  {team.members.length}/{team.capacity}
                </span>
                {isHost && room.canRemoveTeam && (
                  <button className="icon" title={`Remove ${team.label}`} onClick={() => onRemoveTeam(team.id)}>
                    ×
                  </button>
                )}
              </span>
            </div>

            <ul className="member-list">
              {team.members.map((member, index) => memberCard(member, index, team.colorIndex))}
              {team.members.length === 0 && <li className="empty-hint" />}
            </ul>
          </div>
        ))}

        {isHost && room.canAddTeam && (
          <button className="team-col add-team" onClick={onAddTeam} title="Add a team">
            + team
          </button>
        )}
      </div>

      <div
        className={`spectator-zone${target?.key === "spectators" ? " over" : ""}`}
        data-drop="spectators"
      >
        <span className="muted small">Spectators</span>
        <ul className="member-list horizontal">
          {room.spectators.map((member, index) => memberCard(member, index, null))}
        </ul>
      </div>

      {drag && (
        <div className="drag-ghost" style={{ left: drag.x, top: drag.y }}>
          <span className="chip" style={{ background: teamColor(drag.colorIndex) }} />
          {drag.name}
        </div>
      )}
    </>
  );
}

const memberKey = (teamId: TeamId | null, index: number) => `m${teamId ?? "s"}-${index}`;

/** What's under the pointer: a player (insert before them), a team, or the bench. */
function hitTest(x: number, y: number): DropTarget | null {
  const el = document.elementFromPoint(x, y)?.closest("[data-drop]") as HTMLElement | null;
  if (!el) return null;

  if (el.dataset.drop === "spectators") return { teamId: null, key: "spectators" };
  if (el.dataset.drop === "member") {
    const teamId = el.dataset.team === "" ? null : Number(el.dataset.team);
    const index = Number(el.dataset.index);
    return { teamId, index, key: memberKey(teamId, index) };
  }
  if (el.dataset.drop === "team") {
    const teamId = Number(el.dataset.team);
    return { teamId, key: `t${teamId}` };
  }
  return null;
}
