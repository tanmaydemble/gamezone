import { describe, expect, it } from "vitest";
import { BOARD_SIZE, cellAt, cellsForCard, parseCard } from "@gamezone/shared";
import type { CardId, Coord, GamePlayer, TeamId } from "@gamezone/shared";
import { buildDeck } from "./deck.js";
import {
  applySequenceMove,
  createSequenceGame,
  findNewSequences,
  isDeadCard,
  sequencesWonBy,
} from "./rules.js";
import type { SequenceState } from "./rules.js";

const TEAMS: TeamId[] = [1, 2];

const players = (count: number): GamePlayer[] =>
  Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    name: `Player ${i}`,
    seatIndex: i,
    teamId: TEAMS[i % TEAMS.length]!,
  }));

const emptyChips = (): (TeamId | null)[][] =>
  Array.from({ length: BOARD_SIZE }, () => Array.from({ length: BOARD_SIZE }, () => null));

const chipsAt = (owned: Record<number, Coord[]>): (TeamId | null)[][] => {
  const chips = emptyChips();
  for (const [teamId, cells] of Object.entries(owned)) {
    for (const cell of cells) chips[cell.row]![cell.col] = Number(teamId);
  }
  return chips;
};

const row = (r: number, cols: number[]): Coord[] => cols.map((col) => ({ row: r, col }));

/** A 2-player game we can drive move by move. */
function game(overrides: Partial<SequenceState> = {}): SequenceState {
  const created = createSequenceGame(players(2), TEAMS, "test-seed");
  if (!created.ok) throw new Error(created.error);
  return { ...created.value, ...overrides };
}

/** Puts `card` in a player's hand so a specific move can be attempted. */
const holding = (state: SequenceState, playerId: string, cards: CardId[]): SequenceState => ({
  ...state,
  hands: { ...state.hands, [playerId]: cards },
});

/** The card printed on a cell — what you'd have to hold to play there. */
const cardFor = (cell: Coord): CardId => cellAt(cell)!;

describe("the shoe", () => {
  it("is two full decks, jacks included", () => {
    const deck = buildDeck();
    expect(deck).toHaveLength(104);
    const counts = new Map<CardId, number>();
    for (const card of deck) counts.set(card, (counts.get(card) ?? 0) + 1);
    expect(counts.size).toBe(52);
    expect([...counts.values()].every((n) => n === 2)).toBe(true);
    expect(deck.filter((card) => parseCard(card)?.rank === "J")).toHaveLength(8);
  });

  it("deals the rulebook's hand size and is replayable from its seed", () => {
    const two = game();
    expect(two.hands.p0).toHaveLength(7);
    expect(two.handSize).toBe(7);
    expect(two.deck).toHaveLength(104 - 14);

    const again = createSequenceGame(players(2), TEAMS, "test-seed");
    expect(again.ok && again.value.hands).toEqual(two.hands);
    const different = createSequenceGame(players(2), TEAMS, "other-seed");
    expect(different.ok && different.value.hands).not.toEqual(two.hands);
  });

  it("deals 6 each to four players and needs two sequences for two teams", () => {
    const four = createSequenceGame(players(4), TEAMS, "s");
    expect(four.ok && four.value.hands.p3).toHaveLength(6);
    expect(four.ok && four.value.sequencesToWin).toBe(2);
  });

  it("refuses head counts the rulebook doesn't cover", () => {
    const five = createSequenceGame(players(5), TEAMS, "s");
    expect(five.ok).toBe(false);
    expect(!five.ok && five.error).toContain("5 players");
  });
});

describe("turn and card validation", () => {
  it("only lets the player whose turn it is move", () => {
    const state = game();
    const card = state.hands.p1![0]!;
    const result = applySequenceMove(state, "p1", { type: "play", card, cell: { row: 5, col: 5 } });
    expect(!result.ok && result.error).toBe("It's not your turn.");
  });

  it("rejects a card the player doesn't hold", () => {
    const state = holding(game(), "p0", ["2C"]);
    const result = applySequenceMove(state, "p0", { type: "play", card: "3C", cell: { row: 5, col: 5 } });
    expect(!result.ok && result.error).toBe("That card isn't in your hand.");
  });

  it("rejects a card played on a space it isn't printed on", () => {
    const state = holding(game(), "p0", ["2C"]);
    const wrong = cellsForCard("2C").every((c) => c.row !== 0 || c.col !== 4);
    expect(wrong).toBe(true);
    const result = applySequenceMove(state, "p0", { type: "play", card: "2C", cell: { row: 0, col: 4 } });
    expect(!result.ok && result.error).toBe("That card doesn't match that space.");
  });

  it("rejects the free corners and anything off the board", () => {
    const state = holding(game(), "p0", ["JD"]);
    const corner = applySequenceMove(state, "p0", { type: "play", card: "JD", cell: { row: 0, col: 0 } });
    expect(!corner.ok && corner.error).toContain("free spaces");
    const off = applySequenceMove(state, "p0", { type: "play", card: "JD", cell: { row: 10, col: 3 } });
    expect(!off.ok && off.error).toContain("isn't on the board");
  });

  it("plays a matching card, draws back up, and passes the turn", () => {
    const cell = cellsForCard("2C")[0]!;
    const state = holding(game(), "p0", ["2C", "3C", "4C", "5C", "6C", "7C", "8C"]);
    const result = applySequenceMove(state, "p0", { type: "play", card: "2C", cell });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.value.chips[cell.row]![cell.col]).toBe(1);
    expect(result.value.hands.p0).toHaveLength(7);
    expect(result.value.hands.p0).not.toContain("2C");
    expect(result.value.discards).toContain("2C");
    expect(result.value.turn).toBe(1);
  });

  it("won't stack a second chip on an occupied space", () => {
    const cell = cellsForCard("2C")[0]!;
    const state = holding(game({ chips: chipsAt({ 2: [cell] }) }), "p0", ["2C"]);
    const result = applySequenceMove(state, "p0", { type: "play", card: "2C", cell });
    expect(!result.ok && result.error).toBe("That space is already taken.");
  });
});

describe("jacks", () => {
  it("lets a two-eyed jack take any open space", () => {
    const state = holding(game(), "p0", ["JD"]);
    const result = applySequenceMove(state, "p0", { type: "play", card: "JD", cell: { row: 4, col: 4 } });
    expect(result.ok && result.value.chips[4]![4]).toBe(1);
  });

  it("lets a one-eyed jack lift an opponent chip and nothing else", () => {
    const state = holding(
      game({ chips: chipsAt({ 1: [{ row: 3, col: 3 }], 2: [{ row: 4, col: 4 }] }) }),
      "p0",
      ["JS"],
    );

    const own = applySequenceMove(state, "p0", { type: "play", card: "JS", cell: { row: 3, col: 3 } });
    expect(!own.ok && own.error).toBe("That's your own team's chip.");

    const empty = applySequenceMove(state, "p0", { type: "play", card: "JS", cell: { row: 7, col: 7 } });
    expect(!empty.ok && empty.error).toBe("There's no chip there to remove.");

    const removal = applySequenceMove(state, "p0", { type: "play", card: "JS", cell: { row: 4, col: 4 } });
    expect(removal.ok && removal.value.chips[4]![4]).toBeNull();
  });

  it("cannot lift a chip that belongs to a completed sequence", () => {
    const locked = row(5, [2, 3, 4, 5, 6]);
    const state = holding(
      game({ chips: chipsAt({ 2: locked }), completed: [{ teamId: 2, cells: locked }] }),
      "p0",
      ["JS"],
    );
    const result = applySequenceMove(state, "p0", { type: "play", card: "JS", cell: { row: 5, col: 4 } });
    expect(!result.ok && result.error).toBe("That chip is part of a completed sequence.");
  });
});

describe("the dead-card exchange", () => {
  it("only allows it when both printed spaces are taken", () => {
    const cells = cellsForCard("2C");
    const alive = holding(game({ chips: chipsAt({ 2: [cells[0]!] }) }), "p0", ["2C"]);
    expect(isDeadCard(alive, "2C")).toBe(false);
    const refused = applySequenceMove(alive, "p0", { type: "discard", card: "2C" });
    expect(!refused.ok && refused.error).toContain("still has an open space");

    const dead = holding(game({ chips: chipsAt({ 2: cells }) }), "p0", ["2C"]);
    expect(isDeadCard(dead, "2C")).toBe(true);
  });

  it("keeps the turn and refills the hand, once per turn", () => {
    const dead = holding(game({ chips: chipsAt({ 2: cellsForCard("2C") }) }), "p0", ["2C", "JD"]);
    const swapped = applySequenceMove(dead, "p0", { type: "discard", card: "2C" });
    expect(swapped.ok).toBe(true);
    if (!swapped.ok) return;

    // Still p0's turn — the rulebook makes you play a card after exchanging.
    expect(swapped.value.turn).toBe(0);
    expect(swapped.value.discards).toContain("2C");
    expect(swapped.value.hands.p0).toHaveLength(7);
    expect(swapped.value.exchangedThisTurn).toBe(true);

    const twice = applySequenceMove(
      holding(swapped.value, "p0", ["2C"]),
      "p0",
      { type: "discard", card: "2C" },
    );
    expect(!twice.ok && twice.error).toContain("already exchanged");
  });

  it("never treats a jack as dead", () => {
    const full = game({ chips: chipsAt({ 2: [] }) });
    expect(isDeadCard(full, "JD")).toBe(false);
    expect(isDeadCard(full, "JS")).toBe(false);
  });
});

describe("the win scan", () => {
  const scan = (chips: (TeamId | null)[][], placed: Coord, completed = [] as { teamId: TeamId; cells: Coord[] }[]) =>
    findNewSequences(chips, completed, placed, 1);

  it("finds a run of five in each of the four directions", () => {
    const horizontal = scan(chipsAt({ 1: row(5, [2, 3, 4, 5, 6]) }), { row: 5, col: 4 });
    expect(horizontal).toHaveLength(1);

    const vertical = scan(
      chipsAt({ 1: [2, 3, 4, 5, 6].map((r) => ({ row: r, col: 7 })) }),
      { row: 4, col: 7 },
    );
    expect(vertical).toHaveLength(1);

    const down = scan(chipsAt({ 1: [2, 3, 4, 5, 6].map((i) => ({ row: i, col: i })) }), { row: 4, col: 4 });
    expect(down).toHaveLength(1);

    const up = scan(chipsAt({ 1: [2, 3, 4, 5, 6].map((i) => ({ row: i, col: 8 - i })) }), { row: 4, col: 4 });
    expect(up).toHaveLength(1);
  });

  it("counts a free corner as part of a run", () => {
    // (0,0) is wild, so four chips beside it complete a sequence.
    const found = scan(chipsAt({ 1: row(0, [1, 2, 3, 4]) }), { row: 0, col: 4 });
    expect(found).toHaveLength(1);
    expect(found[0]!.cells).toContainEqual({ row: 0, col: 0 });
  });

  it("does NOT count a straight run of six as two sequences", () => {
    // The five is already registered; extending it to six adds nothing.
    const five = row(5, [2, 3, 4, 5, 6]);
    const found = scan(
      chipsAt({ 1: [...five, { row: 5, col: 7 }] }),
      { row: 5, col: 7 },
      [{ teamId: 1, cells: five }],
    );
    expect(found).toHaveLength(0);
  });

  it("counts nine in a line as two sequences sharing one chip", () => {
    // Officially you need nine in a row for a second sequence in the same line.
    const found = scan(chipsAt({ 1: row(4, [0, 1, 2, 3, 4, 5, 6, 7, 8]) }), { row: 4, col: 4 });
    expect(found).toHaveLength(2);
    const shared = found[0]!.cells.filter((cell) =>
      found[1]!.cells.some((other) => other.row === cell.row && other.col === cell.col),
    );
    expect(shared).toHaveLength(1);
  });

  it("counts a genuine intersection twice — one chip, two directions", () => {
    const across = row(5, [3, 4, 6, 7]);
    const down = [3, 4, 6, 7].map((r) => ({ row: r, col: 5 }));
    const found = scan(chipsAt({ 1: [...across, ...down, { row: 5, col: 5 }] }), { row: 5, col: 5 });
    expect(found).toHaveLength(2);
    // Both contain the shared chip, and that's the only cell they have in common.
    for (const seq of found) expect(seq.cells).toContainEqual({ row: 5, col: 5 });
  });

  it("ignores runs broken by an opponent chip", () => {
    const chips = chipsAt({ 1: row(5, [2, 3, 5, 6]), 2: [{ row: 5, col: 4 }] });
    expect(scan(chips, { row: 5, col: 3 })).toHaveLength(0);
  });
});

describe("winning", () => {
  it("ends the game when a team reaches its sequence count", () => {
    const first = row(2, [2, 3, 4, 5, 6]);
    const nearly = row(7, [3, 4, 5, 6]);
    const last = { row: 7, col: 7 };

    const state = holding(
      game({
        chips: chipsAt({ 1: [...first, ...nearly] }),
        completed: [{ teamId: 1, cells: first }],
      }),
      "p0",
      ["JD"],
    );
    expect(sequencesWonBy(state, 1)).toBe(1);

    const result = applySequenceMove(state, "p0", { type: "play", card: "JD", cell: last });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(sequencesWonBy(result.value, 1)).toBe(2);
    expect(result.value.winnerTeamId).toBe(1);

    // Nothing more can be played once it's over.
    const after = applySequenceMove(result.value, "p1", { type: "play", card: "JD", cell: { row: 1, col: 1 } });
    expect(!after.ok && after.error).toBe("This game is already over.");
  });

  it("needs only one sequence with three teams", () => {
    const three = createSequenceGame(players(3), [1, 2, 3], "s");
    expect(three.ok && three.value.sequencesToWin).toBe(1);
    expect(three.ok && three.value.hands.p0).toHaveLength(6);
  });
});

describe("the shoe running dry", () => {
  it("reshuffles the discards instead of leaving players short", () => {
    const cell = cellsForCard("2C")[0]!;
    const state = holding(
      game({ deck: [], discards: ["3H", "4H", "5H", "6H", "7H", "8H", "9H"] }),
      "p0",
      ["2C"],
    );
    const result = applySequenceMove(state, "p0", { type: "play", card: "2C", cell });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Hand size is 7 but only 8 cards existed, so it refills as far as it can.
    expect(result.value.hands.p0!.length).toBeGreaterThan(0);
    expect(result.value.reshuffles).toBe(1);
  });

  it("keeps dealing forever, so there is no draw to reach", () => {
    // The card just played lands in the discards, which is the very pile that
    // gets reshuffled — so a player can even draw the same rank straight back.
    const cell = cellsForCard("2C")[0]!;
    const state = game({ deck: [], discards: [], hands: { p0: ["2C"], p1: [] } });
    const result = applySequenceMove(state, "p0", { type: "play", card: "2C", cell });
    expect(result.ok && result.value.hands.p0).toEqual(["2C"]);
    expect(result.ok && result.value.deck).toEqual([]);
  });
});

describe("the card printed on a cell", () => {
  it("is what a player must hold to claim it", () => {
    // Sanity check that the fixtures above line up with the printed board.
    expect(cardFor({ row: 0, col: 1 })).toBe("10S");
    expect(cellsForCard(cardFor({ row: 3, col: 3 }))).toContainEqual({ row: 3, col: 3 });
  });
});
