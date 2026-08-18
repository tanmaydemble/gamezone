"use client";

import { useState } from "react";
import type { ReactNode } from "react";
import { isDeadCard, isOneEyedJack, legalTargets } from "@gamezone/shared";
import type { CardId, Coord, PlayerId, SequenceGameView } from "@gamezone/shared";
import { teamColor } from "../../lib/config";
import Hand from "./Hand";
import SequenceBoard from "./SequenceBoard";

export interface SequenceMove {
  card: CardId;
  cell: Coord;
}

interface Props {
  view: SequenceGameView;
  /** Sends the intended move. The server validates it — this UI only proposes. */
  onMove: (move: SequenceMove) => void;
  onDiscard: (card: CardId) => void;
  /** Who's away. Presence belongs to the room layer, not to the game state. */
  offlineIds?: readonly PlayerId[];
  /** Room-level controls (code, leave, rematch) slotted into the status strip. */
  controls?: ReactNode;
}

/**
 * The whole table on one screen: a compact status strip, the board taking every
 * pixel that's left, and the hand pinned along the bottom. Nothing here decides
 * whether a move is legal — highlights are a hint, the server has the last word.
 */
export default function SequenceTable({ view, onMove, onDiscard, offlineIds, controls }: Props) {
  const [selectedCard, setSelectedCard] = useState<CardId | null>(null);
  const yourTurn = view.turnPlayerId === view.youId && view.winnerTeamId === null;
  const you = view.players.find((player) => player.id === view.youId) ?? null;
  const deadCards = view.hand.filter((card) => isDeadCard(view, card));
  const offline = new Set(offlineIds ?? []);
  const selectionIsDead = selectedCard !== null && deadCards.includes(selectedCard);

  function tapCell(cell: Coord) {
    if (!yourTurn || selectedCard === null) return;
    const legal = legalTargets(view, selectedCard).some((c) => c.row === cell.row && c.col === cell.col);
    if (!legal) return;
    onMove({ card: selectedCard, cell });
    setSelectedCard(null);
  }

  return (
    <div className="table-shell">
      <div className="table-status">
        <div className="row" style={{ gap: 8, flexWrap: "wrap", minWidth: 0 }}>
          {view.teams.map((team) => (
            <span key={team.id} className="team-pill">
              <span className="chip" style={{ background: teamColor(team.colorIndex) }} />
              {team.label}
              <span className="muted small">
                {team.sequencesWon}/{view.sequencesToWin}
              </span>
            </span>
          ))}
        </div>
        <div className="row small muted" style={{ gap: 8, flexWrap: "wrap" }}>
          {view.players.map((player) => (
            <span
              key={player.id}
              className={[offline.has(player.id) ? "away" : "", player.id === view.turnPlayerId ? "on-turn" : ""]
                .filter(Boolean)
                .join(" ")}
              title={offline.has(player.id) ? `${player.name} is away` : undefined}
            >
              {player.name} {player.handCount}
            </span>
          ))}
          <span>· deck {view.deckCount}</span>
          {controls}
        </div>
      </div>

      <SequenceBoard view={view} selectedCard={selectedCard} onCellTap={tapCell} />

      <div className="hand-dock">
        <div className="hand-prompt small">
          <span className={view.winnerTeamId !== null ? "won" : yourTurn ? "" : "muted"}>
            {prompt(view, yourTurn, selectedCard, selectionIsDead, you?.name)}
          </span>
          {selectionIsDead && view.canExchange && (
            <button
              className="primary"
              onClick={() => {
                onDiscard(selectedCard!);
                setSelectedCard(null);
              }}
            >
              Discard &amp; redraw
            </button>
          )}
        </div>
        <Hand
          hand={view.hand}
          deadCards={deadCards}
          selectedCard={selectedCard}
          yourTurn={yourTurn}
          onSelect={setSelectedCard}
        />
      </div>
    </div>
  );
}

/** One line telling the player exactly what to do next — no rules panel needed. */
function prompt(
  view: SequenceGameView,
  yourTurn: boolean,
  selectedCard: CardId | null,
  selectionIsDead: boolean,
  yourName: string | undefined,
): string {
  if (view.winnerTeamId !== null) {
    const winner = view.teams.find((team) => team.id === view.winnerTeamId);
    return `${winner?.label ?? "A team"} wins.`;
  }
  if (!yourTurn) {
    const turn = view.players.find((player) => player.id === view.turnPlayerId);
    return `Waiting for ${turn?.name ?? "the next player"}…`;
  }
  if (selectedCard === null) return `Your turn, ${yourName ?? "you"} — pick a card.`;
  if (selectionIsDead) return "Both spaces for that card are taken.";
  if (isOneEyedJack(selectedCard)) return "Tap an opponent's chip to remove it.";
  return "Tap a highlighted space.";
}
