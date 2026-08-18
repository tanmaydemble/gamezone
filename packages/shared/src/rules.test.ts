import { describe, expect, it } from "vitest";
import { findGameMeta, teamCapacity, validateRoster } from "./games";
import { SEQUENCE_HAND_SIZE, describeSequenceRoster, sequenceHandSize, sequenceSequencesToWin } from "./sequence";

const sequence = findGameMeta("sequence")!;
const uno = findGameMeta("uno")!;
const catan = findGameMeta("catan")!;

describe("Sequence reference numbers (official rulebook)", () => {
  it("deals the printed number of cards for every legal head count", () => {
    expect(SEQUENCE_HAND_SIZE).toEqual({ 2: 7, 3: 6, 4: 6, 6: 5, 8: 4, 9: 4, 10: 3, 12: 3 });
  });

  it("keys hand size off total players, not team count", () => {
    // 4 players is 6 cards whether that's 2v2 or four individuals.
    expect(sequenceHandSize(4)).toBe(6);
    expect(sequenceHandSize(12)).toBe(3);
  });

  it("returns null for head counts the game doesn't allow", () => {
    expect(sequenceHandSize(5)).toBeNull();
    expect(sequenceHandSize(7)).toBeNull();
  });

  it("needs two sequences for two teams and one for three", () => {
    expect(sequenceSequencesToWin(2)).toBe(2);
    expect(sequenceSequencesToWin(3)).toBe(1);
    expect(sequenceSequencesToWin(4)).toBeNull();
  });

  it("summarises a roster the way the lobby shows it", () => {
    expect(describeSequenceRoster([1, 1])).toBe("2 players head to head · 7 cards each · 2 sequences to win");
    expect(describeSequenceRoster([3, 3])).toBe("2 teams of 3 · 5 cards each · 2 sequences to win");
    expect(describeSequenceRoster([3, 3, 3])).toBe("3 teams of 3 · 4 cards each · 1 sequence to win");
    expect(describeSequenceRoster([2, 3])).toBeNull();
  });
});

describe("roster validation", () => {
  it("accepts every legal Sequence shape", () => {
    for (const teams of [[1, 1], [1, 1, 1], [2, 2], [2, 2, 2], [3, 3], [3, 3, 3], [4, 4], [5, 5], [6, 6], [4, 4, 4]]) {
      expect(validateRoster(sequence, teams)).toBeNull();
    }
  });

  it("rejects unequal teams and points at the fix", () => {
    expect(validateRoster(sequence, [3, 1])).toBe(
      "Teams must be the same size. Move 1 player from Team 1 to Team 2.",
    );
    expect(validateRoster(sequence, [5, 1])).toMatch(/Move 2 players/);
  });

  it("rejects empty teams, too few teams and too many teams", () => {
    expect(validateRoster(sequence, [2, 0])).toMatch(/Team 2 is empty/);
    expect(validateRoster(sequence, [2])).toBe("Sequence needs at least 2 teams.");
    expect(validateRoster(sequence, [1, 1, 1, 1])).toBe("Sequence allows at most 3 teams.");
  });

  it("rejects more than twelve players", () => {
    expect(validateRoster(sequence, [7, 7])).toBe("Sequence allows at most 12 players.");
  });

  it("rejects a head count that can't split evenly", () => {
    // Reachable for a game with an odd allowed total but equal teams not required.
    const oddGame = { ...sequence, requireEqualTeams: false };
    expect(validateRoster(oddGame, [3, 2])).toMatch(/5 players can't be split evenly/);
  });

  it("holds individual games to one player per team", () => {
    expect(validateRoster(uno, [1, 1, 1])).toBeNull();
    expect(validateRoster(uno, [2, 1])).toBe("Uno is played individually — one player per team.");
    expect(validateRoster(catan, [1, 1])).toBe("Catan needs at least 3 teams.");
    expect(validateRoster(catan, [1, 1, 1, 1])).toBeNull();
  });
});

describe("team capacity", () => {
  it("splits the player cap across the teams that exist", () => {
    expect(teamCapacity(sequence, 2)).toBe(6);
    expect(teamCapacity(sequence, 3)).toBe(4);
  });

  it("is one for individual games", () => {
    expect(teamCapacity(uno, 2)).toBe(1);
    expect(teamCapacity(catan, 4)).toBe(1);
  });
});
