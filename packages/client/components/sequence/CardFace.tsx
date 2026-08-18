import { SUIT_GLYPH, describeCard, isRed, parseCard } from "@gamezone/shared";
import type { CardId } from "@gamezone/shared";

/**
 * A deliberately un-realistic card face: one large suit glyph in the middle and
 * the rank in two opposite corners. At board zoom a real pip layout is unreadable
 * — a single big glyph plus a rank is legible at a glance on a phone.
 */
export default function CardFace({ id, dim = false }: { id: CardId; dim?: boolean }) {
  const card = parseCard(id);
  if (!card) return null;

  return (
    <span className={`face${isRed(card.suit) ? " red" : " black"}${dim ? " dim" : ""}`} aria-label={describeCard(id)}>
      <span className="face-rank tl">{card.rank}</span>
      <span className="face-suit">{SUIT_GLYPH[card.suit]}</span>
      <span className="face-rank br">{card.rank}</span>
    </span>
  );
}
