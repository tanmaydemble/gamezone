import { BOARD_SIZE, cellsForCard } from "@gamezone/shared";
import type { CardId, Coord, SequenceGameView } from "@gamezone/shared";

/**
 * A hand-built board state for the /table preview, so the UI can be looked at and
 * poked before the server game module exists. Nothing imports this from the room
 * path — it is only ever the preview's fixture.
 */
export function demoView(): SequenceGameView {
  const chips: (number | null)[][] = Array.from({ length: BOARD_SIZE }, () =>
    Array.from({ length: BOARD_SIZE }, () => null),
  );
  const place = (cells: Coord[], colorIndex: number) => {
    for (const { row, col } of cells) chips[row]![col] = colorIndex;
  };

  // Blue is one sequence up: five along row 5.
  const blueRun: Coord[] = [2, 3, 4, 5, 6].map((col) => ({ row: 5, col }));
  place(blueRun, 0);
  place(
    [
      { row: 4, col: 7 },
      { row: 6, col: 8 },
      { row: 7, col: 4 },
      { row: 3, col: 1 },
      { row: 8, col: 6 },
    ],
    0,
  );
  place(
    [
      { row: 2, col: 4 },
      { row: 3, col: 5 },
      { row: 4, col: 4 },
      { row: 6, col: 2 },
      { row: 7, col: 7 },
      { row: 8, col: 2 },
    ],
    1,
  );
  // Both 7♦ spaces taken, so the 7♦ in hand shows up as a dead card.
  place(cellsForCard("7D"), 1);

  const hand: CardId[] = ["JD", "JH", "7D", "AS", "10H", "3C", "QD"];

  return {
    chips,
    hand,
    deadCards: ["7D"],
    players: [
      { id: "you", name: "You", teamId: 1, colorIndex: 0, handCount: hand.length },
      { id: "b", name: "Priya", teamId: 2, colorIndex: 1, handCount: 7 },
      { id: "c", name: "Sam", teamId: 1, colorIndex: 0, handCount: 7 },
      { id: "d", name: "Ravi", teamId: 2, colorIndex: 1, handCount: 7 },
    ],
    teams: [
      { id: 1, label: "Team 1", colorIndex: 0, sequencesWon: 1 },
      { id: 2, label: "Team 2", colorIndex: 1, sequencesWon: 0 },
    ],
    completedSequences: [{ teamId: 1, cells: blueRun }],
    turnPlayerId: "you",
    youId: "you",
    deckCount: 76,
    sequencesToWin: 2,
    lastPlaced: { row: 8, col: 2 },
    canExchange: true,
    winnerTeamId: null,
  };
}
