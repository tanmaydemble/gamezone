"use client";

import { useState } from "react";
import { chipAt } from "@gamezone/shared";
import type { CardId, SequenceGameView } from "@gamezone/shared";
import SequenceTable from "../../components/sequence/SequenceTable";
import type { SequenceMove } from "../../components/sequence/SequenceTable";
import { demoView } from "./demoView";

/**
 * Board preview. It applies moves locally — which the real table must never do,
 * the server owns state there — purely so the interactions can be felt before
 * Phase 2 wires up the game module.
 */
export default function TablePreview() {
  const [view, setView] = useState<SequenceGameView>(demoView);

  function applyLocally(move: SequenceMove) {
    setView((current) => {
      const you = current.players.find((player) => player.id === current.youId)!;
      const chips = current.chips.map((row) => [...row]);
      const removing = chipAt(current, move.cell) !== null;
      chips[move.cell.row]![move.cell.col] = removing ? null : you.colorIndex;
      return { ...current, chips, hand: drop(current.hand, move.card), lastPlaced: move.cell };
    });
  }

  return (
    <SequenceTable
      view={view}
      onMove={applyLocally}
      onDiscard={(card) => setView((current) => ({ ...current, hand: drop(current.hand, card) }))}
    />
  );
}

/** Removes one copy — two decks mean a card can be in hand twice. */
function drop(hand: readonly CardId[], card: CardId): CardId[] {
  const index = hand.indexOf(card);
  return index === -1 ? [...hand] : [...hand.slice(0, index), ...hand.slice(index + 1)];
}
