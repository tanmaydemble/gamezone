/**
 * The printed Sequence board: a fixed 10x10 grid of `cell -> cardId`.
 *
 * Transcribed row by row from the reference board photo. Every non-jack card
 * appears exactly twice (two decks are printed on the board) and the four
 * corners are FREE/wild spaces belonging to every team. Jacks are never on the
 * board — they're played from the hand as wild / remove cards.
 *
 * `BOARD_LAYOUT` is asserted against both of those invariants in the tests, so a
 * typo here fails the suite instead of quietly making a card unplayable.
 */

export type Suit = "S" | "H" | "D" | "C";
export type Rank = "A" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "10" | "J" | "Q" | "K";

/** e.g. "AS" (ace of spades), "10H", "QD". */
export type CardId = string;

export const SUITS: readonly Suit[] = ["S", "H", "D", "C"];
export const SUIT_GLYPH: Readonly<Record<Suit, string>> = { S: "♠", H: "♥", D: "♦", C: "♣" };
export const SUIT_NAME: Readonly<Record<Suit, string>> = {
  S: "spades",
  H: "hearts",
  D: "diamonds",
  C: "clubs",
};
export const RANK_NAME: Readonly<Record<Rank, string>> = {
  A: "ace",
  "2": "two",
  "3": "three",
  "4": "four",
  "5": "five",
  "6": "six",
  "7": "seven",
  "8": "eight",
  "9": "nine",
  "10": "ten",
  J: "jack",
  Q: "queen",
  K: "king",
};

export const BOARD_SIZE = 10;

/** A free corner. Distinct from a card so board cells stay a plain union. */
export const FREE = null;
export type BoardCell = CardId | typeof FREE;

/**
 * Row 0 is the top row as printed, column 0 the left edge.
 * Corners (0,0), (0,9), (9,0), (9,9) are the free spaces.
 */
export const BOARD_LAYOUT: readonly (readonly BoardCell[])[] = [
  [FREE, "10S", "QS", "KS", "AS", "2D", "3D", "4D", "5D", FREE],
  ["9S", "10H", "9H", "8H", "7H", "6H", "5H", "4H", "3H", "6D"],
  ["8S", "QH", "7D", "8D", "9D", "10D", "QD", "KD", "2H", "7D"],
  ["7S", "KH", "6D", "2C", "AH", "KH", "QH", "AD", "2S", "8D"],
  ["6S", "AH", "5D", "3C", "4H", "3H", "10H", "AC", "3S", "9D"],
  ["5S", "2C", "4D", "4C", "5H", "2H", "9H", "KC", "4S", "10D"],
  ["4S", "3C", "3D", "5C", "6H", "7H", "8H", "QC", "5S", "QD"],
  ["3S", "4C", "2D", "6C", "7C", "8C", "9C", "10C", "6S", "KD"],
  ["2S", "5C", "AS", "KS", "QS", "10S", "9S", "8S", "7S", "AD"],
  [FREE, "6C", "7C", "8C", "9C", "10C", "QC", "KC", "AC", FREE],
];

export interface Coord {
  row: number;
  col: number;
}

export const isCorner = ({ row, col }: Coord): boolean =>
  (row === 0 || row === BOARD_SIZE - 1) && (col === 0 || col === BOARD_SIZE - 1);

export const cellAt = ({ row, col }: Coord): BoardCell => BOARD_LAYOUT[row]?.[col] ?? FREE;

export const cardId = (rank: Rank, suit: Suit): CardId => `${rank}${suit}`;

/** Splits "10H" into its rank and suit. Returns null for anything unparseable. */
export function parseCard(id: CardId): { rank: Rank; suit: Suit } | null {
  const match = /^(A|2|3|4|5|6|7|8|9|10|J|Q|K)(S|H|D|C)$/.exec(id);
  return match ? { rank: match[1] as Rank, suit: match[2] as Suit } : null;
}

export const isRed = (suit: Suit): boolean => suit === "H" || suit === "D";

/** Two-eyed jacks (diamonds, clubs) are wild; one-eyed jacks (hearts, spades) remove. */
export const isTwoEyedJack = (id: CardId): boolean => id === "JD" || id === "JC";
export const isOneEyedJack = (id: CardId): boolean => id === "JH" || id === "JS";
export const isJack = (id: CardId): boolean => parseCard(id)?.rank === "J";

/** Spoken form for screen readers and tooltips, e.g. "ten of hearts". */
export function describeCard(id: CardId): string {
  const card = parseCard(id);
  if (!card) return id;
  return `${RANK_NAME[card.rank]} of ${SUIT_NAME[card.suit]}`;
}

/** Both printed cells for a card — the pair a dead-card check looks at. */
export function cellsForCard(id: CardId): Coord[] {
  const cells: Coord[] = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) {
      if (cellAt({ row, col }) === id) cells.push({ row, col });
    }
  }
  return cells;
}
