import { describe, expect, it } from "vitest";
import {
  BOARD_LAYOUT,
  BOARD_SIZE,
  FREE,
  RANK_NAME,
  SUITS,
  cardId,
  cellAt,
  cellsForCard,
  describeCard,
  isCorner,
  isOneEyedJack,
  isTwoEyedJack,
  parseCard,
} from "./sequenceBoard";
import type { CardId, Rank } from "./sequenceBoard";

const NON_JACK_RANKS: Rank[] = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "Q", "K"];

describe("the printed board", () => {
  it("is 10 rows of 10 cells", () => {
    expect(BOARD_LAYOUT).toHaveLength(BOARD_SIZE);
    for (const row of BOARD_LAYOUT) expect(row).toHaveLength(BOARD_SIZE);
  });

  it("is free exactly at the four corners", () => {
    for (let row = 0; row < BOARD_SIZE; row += 1) {
      for (let col = 0; col < BOARD_SIZE; col += 1) {
        expect(cellAt({ row, col }) === FREE).toBe(isCorner({ row, col }));
      }
    }
  });

  it("prints every non-jack card exactly twice and no jacks at all", () => {
    const counts = new Map<CardId, number>();
    for (const row of BOARD_LAYOUT) {
      for (const cell of row) {
        if (cell === FREE) continue;
        expect(parseCard(cell), `${cell} is not a card`).not.toBeNull();
        counts.set(cell, (counts.get(cell) ?? 0) + 1);
      }
    }

    // 48 distinct non-jack cards x 2 = 96 cells = 100 minus the 4 corners.
    expect(counts.size).toBe(48);
    for (const suit of SUITS) {
      for (const rank of NON_JACK_RANKS) {
        expect(counts.get(cardId(rank, suit)), `${describeCard(cardId(rank, suit))}`).toBe(2);
      }
    }
    for (const suit of SUITS) expect(counts.get(cardId("J", suit))).toBeUndefined();
  });

  it("gives each card its two cells for the dead-card check", () => {
    expect(cellsForCard("10S")).toEqual([
      { row: 0, col: 1 },
      { row: 8, col: 5 },
    ]);
    expect(cellsForCard("JD")).toEqual([]);
  });

  it("splits jacks into the two-eyed (wild) and one-eyed (remove) pairs", () => {
    expect(["JD", "JC"].every(isTwoEyedJack)).toBe(true);
    expect(["JH", "JS"].every(isOneEyedJack)).toBe(true);
    expect(isTwoEyedJack("JH")).toBe(false);
    expect(isOneEyedJack("JC")).toBe(false);
  });

  it("names cards for screen readers", () => {
    expect(describeCard("10H")).toBe("ten of hearts");
    expect(describeCard("AS")).toBe("ace of spades");
    expect(RANK_NAME.Q).toBe("queen");
  });
});

/**
 * A transcription guard: these are the rows as printed on the reference board,
 * spelled out again in a different shape so a slipped cell shows up as a diff
 * rather than as a mysteriously unplayable card.
 */
describe("row-by-row transcription", () => {
  const ROWS = [
    "· 10S QS KS AS 2D 3D 4D 5D ·",
    "9S 10H 9H 8H 7H 6H 5H 4H 3H 6D",
    "8S QH 7D 8D 9D 10D QD KD 2H 7D",
    "7S KH 6D 2C AH KH QH AD 2S 8D",
    "6S AH 5D 3C 4H 3H 10H AC 3S 9D",
    "5S 2C 4D 4C 5H 2H 9H KC 4S 10D",
    "4S 3C 3D 5C 6H 7H 8H QC 5S QD",
    "3S 4C 2D 6C 7C 8C 9C 10C 6S KD",
    "2S 5C AS KS QS 10S 9S 8S 7S AD",
    "· 6C 7C 8C 9C 10C QC KC AC ·",
  ];

  it("matches the layout constant", () => {
    const rendered = BOARD_LAYOUT.map((row) => row.map((cell) => cell ?? "·").join(" "));
    expect(rendered).toEqual(ROWS);
  });
});
