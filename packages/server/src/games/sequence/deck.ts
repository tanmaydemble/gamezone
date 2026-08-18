/**
 * The shoe: two full decks, shuffled deterministically from a seed.
 *
 * Seeded rather than `Math.random` so `createGame` stays pure — the same seed
 * always deals the same game, which is what makes the rules testable. The seed
 * itself is generated at the socket edge, where I/O belongs.
 */
import { SUITS, cardId } from "@gamezone/shared";
import type { CardId, Rank } from "@gamezone/shared";

const RANKS: readonly Rank[] = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

/** 104 cards: two standard decks, jacks included (they're played, not printed). */
export function buildDeck(): CardId[] {
  const deck: CardId[] = [];
  for (let copy = 0; copy < 2; copy += 1) {
    for (const suit of SUITS) {
      for (const rank of RANKS) deck.push(cardId(rank, suit));
    }
  }
  return deck;
}

/** mulberry32 — small, fast, and good enough to shuffle a card shoe. */
export function rngFrom(seed: string): () => number {
  let state = hash(seed);
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher-Yates. Returns a new array; the input is left alone. */
export function shuffle<T>(items: readonly T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function hash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
