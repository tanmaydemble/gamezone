"use client";

import { describeCard, isOneEyedJack, isTwoEyedJack } from "@gamezone/shared";
import type { CardId } from "@gamezone/shared";
import CardFace from "./CardFace";

interface Props {
  hand: readonly CardId[];
  deadCards: readonly CardId[];
  selectedCard: CardId | null;
  /** Off-turn the hand is still readable, just not playable. */
  yourTurn: boolean;
  onSelect: (card: CardId | null) => void;
}

/**
 * The hand sits along the bottom edge on every screen size and scrolls sideways
 * when it doesn't fit, so a phone never has to shrink the cards to show 7 of them.
 */
export default function Hand({ hand, deadCards, selectedCard, yourTurn, onSelect }: Props) {
  const dead = new Set(deadCards);

  return (
    <div className="hand-strip">
      {hand.length === 0 && <span className="muted small">No cards.</span>}
      {hand.map((card, index) => {
        const isDead = dead.has(card);
        const selected = selectedCard === card;
        const classes = ["hand-card", selected ? "selected" : "", isDead ? "dead" : ""].filter(Boolean).join(" ");

        return (
          <button
            // Two decks: the same card can legitimately be in hand twice.
            key={`${card}-${index}`}
            className={classes}
            disabled={!yourTurn}
            aria-pressed={selected}
            onClick={() => onSelect(selected ? null : card)}
            title={describeCard(card)}
          >
            <span className="hand-face">
              <CardFace id={card} />
            </span>
            {/* Only the cards that need explaining get a label; the rank speaks
                for itself. The row is always there so nothing shifts height. */}
            <span className="hand-tag">{hint(card, isDead)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The one word a card needs, or nothing when the face already says it all. */
function hint(card: CardId, isDead: boolean): string {
  if (isTwoEyedJack(card)) return "wild";
  if (isOneEyedJack(card)) return "remove";
  if (isDead) return "dead";
  return "";
}
