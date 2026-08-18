/**
 * Sequence reference numbers, straight from the official JAX rulebook.
 * These are lobby-facing today; Phase 2's game module reads the same tables.
 */

/**
 * Cards dealt per player, keyed by TOTAL players at the table — note it depends
 * on the head count alone, not on how those players are split into teams.
 */
export const SEQUENCE_HAND_SIZE: Readonly<Record<number, number>> = {
  2: 7,
  3: 6,
  4: 6,
  6: 5,
  8: 4,
  9: 4,
  10: 3,
  12: 3,
};

/** "2 players or 2 teams: TWO sequences. 3 players or 3 teams: ONE sequence." */
export const SEQUENCE_SEQUENCES_TO_WIN: Readonly<Record<number, number>> = {
  2: 2,
  3: 1,
};

export function sequenceHandSize(totalPlayers: number): number | null {
  return SEQUENCE_HAND_SIZE[totalPlayers] ?? null;
}

export function sequenceSequencesToWin(teamCount: number): number | null {
  return SEQUENCE_SEQUENCES_TO_WIN[teamCount] ?? null;
}

export function describeSequenceRoster(teamSizes: number[]): string | null {
  const total = teamSizes.reduce((sum, size) => sum + size, 0);
  const hand = sequenceHandSize(total);
  const toWin = sequenceSequencesToWin(teamSizes.length);
  if (hand === null || toWin === null) return null;

  const teamShape = teamSizes.every((size) => size === 1)
    ? `${total} players head to head`
    : `${teamSizes.length} teams of ${teamSizes[0]}`;
  return `${teamShape} · ${hand} cards each · ${toWin} ${toWin === 1 ? "sequence" : "sequences"} to win`;
}
