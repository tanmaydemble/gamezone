/**
 * Sequence, as pure functions: `state -> Result<state>`. No sockets, no timers,
 * no randomness beyond the seed already baked into the state, so every rule here
 * is unit-testable on a fixture board.
 *
 * Rulings this file encodes (see starter.md):
 *  - Sequences MAY share a chip, so completed sequences are a list of cell sets,
 *    never "claimed" cells. A cell can appear in more than one of them.
 *  - Sharing means an intersection between two different directions, or two runs
 *    in one line that overlap by exactly one chip (which needs nine in a row).
 *    A straight run of 6, 7 or 8 is still ONE sequence.
 *  - A one-eyed jack cannot lift a chip that belongs to any completed sequence.
 *  - The dead-card exchange does not end your turn, and you get one per turn.
 */
import {
  BOARD_SIZE,
  cellsForCard,
  err,
  isCorner,
  isOneEyedJack,
  isTwoEyedJack,
  ok,
  sequenceHandSize,
  sequenceSequencesToWin,
} from "@gamezone/shared";
import type {
  CardId,
  Coord,
  GamePlayer,
  PlayerId,
  Result,
  SequenceMove,
  TeamId,
} from "@gamezone/shared";
import { buildDeck, rngFrom, shuffle } from "./deck.js";

/** A completed run of five. Cells may be shared with another sequence. */
export interface CompletedSequence {
  teamId: TeamId;
  cells: Coord[];
}

/** Authoritative game state. Server-only: clients see the masked view instead. */
export interface SequenceState {
  seed: string;
  /** Seat order, already interleaved across teams by the room layer. */
  players: GamePlayer[];
  /** Team ids in display order; the index is that team's chip color. */
  teamIds: TeamId[];
  /** Chip owner per cell as a team id; null = empty. Corners stay null (wild). */
  chips: (TeamId | null)[][];
  hands: Record<PlayerId, CardId[]>;
  deck: CardId[];
  discards: CardId[];
  /** Bumped each time the discards are reshuffled, so each reshuffle differs. */
  reshuffles: number;
  turn: number;
  handSize: number;
  sequencesToWin: number;
  completed: CompletedSequence[];
  lastPlaced: Coord | null;
  /** One dead-card exchange per turn, per the rulebook. */
  exchangedThisTurn: boolean;
  winnerTeamId: TeamId | null;
}

export function createSequenceGame(
  players: GamePlayer[],
  teamIds: TeamId[],
  seed: string,
): Result<SequenceState> {
  if (players.length === 0) return err("Nobody is sitting at the table.");
  const handSize = sequenceHandSize(players.length);
  if (handSize === null) return err(`Sequence can't be played with ${players.length} players.`);
  const sequencesToWin = sequenceSequencesToWin(teamIds.length);
  if (sequencesToWin === null) return err(`Sequence needs 2 or 3 teams, not ${teamIds.length}.`);

  const deck = shuffle(buildDeck(), rngFrom(seed));
  const hands: Record<PlayerId, CardId[]> = {};
  for (const player of players) hands[player.id] = [];
  // Dealt one card at a time around the table, as you would by hand.
  for (let round = 0; round < handSize; round += 1) {
    for (const player of players) {
      const card = deck.pop();
      if (!card) return err("Not enough cards to deal — too many players.");
      hands[player.id]!.push(card);
    }
  }

  return ok({
    seed,
    players,
    teamIds,
    chips: Array.from({ length: BOARD_SIZE }, () => Array.from({ length: BOARD_SIZE }, () => null)),
    hands,
    deck,
    discards: [],
    reshuffles: 0,
    turn: 0,
    handSize,
    sequencesToWin,
    completed: [],
    lastPlaced: null,
    exchangedThisTurn: false,
    winnerTeamId: null,
  });
}

export function applySequenceMove(
  state: SequenceState,
  playerId: PlayerId,
  move: SequenceMove,
): Result<SequenceState> {
  if (state.winnerTeamId !== null) return err("This game is already over.");

  const current = state.players[state.turn];
  if (!current) return err("The table has no current player.");
  if (current.id !== playerId) return err("It's not your turn.");

  const hand = state.hands[playerId] ?? [];
  if (!move || (move.type !== "play" && move.type !== "discard")) return err("That isn't a move.");
  if (typeof move.card !== "string" || !hand.includes(move.card)) {
    return err("That card isn't in your hand.");
  }

  return move.type === "discard"
    ? exchangeDeadCard(state, playerId, move.card)
    : playCard(state, current, move.card, move.cell);
}

/** The dead-card swap: one per turn, and you still have to play afterwards. */
function exchangeDeadCard(state: SequenceState, playerId: PlayerId, card: CardId): Result<SequenceState> {
  if (state.exchangedThisTurn) return err("You've already exchanged a dead card this turn.");
  if (!isDeadCard(state, card)) return err("That card still has an open space — play it.");

  const swapped = replaceCard(state, playerId, card);
  return ok({ ...swapped, exchangedThisTurn: true });
}

function playCard(
  state: SequenceState,
  current: GamePlayer,
  card: CardId,
  cell: Coord,
): Result<SequenceState> {
  if (!onBoard(cell)) return err("That space isn't on the board.");
  if (isCorner(cell)) return err("The corners are free spaces — you can't play on them.");

  const occupant = state.chips[cell.row]![cell.col]!;
  let chips = state.chips;
  let completed = state.completed;

  if (isOneEyedJack(card)) {
    if (occupant === null) return err("There's no chip there to remove.");
    if (occupant === current.teamId) return err("That's your own team's chip.");
    if (isLocked(state, cell)) return err("That chip is part of a completed sequence.");
    chips = withChip(state.chips, cell, null);
  } else {
    if (occupant !== null) return err("That space is already taken.");
    if (!isTwoEyedJack(card) && !cellsForCard(card).some((c) => sameCell(c, cell))) {
      return err("That card doesn't match that space.");
    }
    chips = withChip(state.chips, cell, current.teamId);
    // Only a placement can complete a sequence; a removal never does.
    completed = [...completed, ...findNewSequences(chips, completed, cell, current.teamId)];
  }

  const played: SequenceState = {
    ...state,
    chips,
    completed,
    lastPlaced: cell,
    hands: { ...state.hands, [current.id]: removeOne(state.hands[current.id] ?? [], card) },
    discards: [...state.discards, card],
  };

  const winner = winningTeam(played);
  if (winner !== null) return ok({ ...played, winnerTeamId: winner });

  return ok(endTurn(drawUpTo(played, current.id)));
}

/* ---------------------------------------------------------------- the scan */

const DIRECTIONS: readonly Coord[] = [
  { row: 0, col: 1 }, // horizontal
  { row: 1, col: 0 }, // vertical
  { row: 1, col: 1 }, // ↘ diagonal
  { row: 1, col: -1 }, // ↙ diagonal
];

/**
 * Sequences completed *by this placement*, scanning all four directions.
 *
 * A candidate is any window of five along the line through `placed` that:
 *   - contains the chip just placed (only that cell changed), and
 *   - overlaps every already-completed sequence of this team by at most one cell.
 *
 * That single overlap rule is what makes a straight run of 6-8 count once while
 * still allowing a genuine intersection — and nine in a line to count twice.
 */
export function findNewSequences(
  chips: readonly (readonly (TeamId | null)[])[],
  completed: readonly CompletedSequence[],
  placed: Coord,
  teamId: TeamId,
): CompletedSequence[] {
  const existing = completed.filter((seq) => seq.teamId === teamId).map((seq) => seq.cells);
  const accepted: Coord[][] = [];

  for (const direction of DIRECTIONS) {
    const line = lineThrough(chips, placed, direction, teamId);
    for (let start = 0; start + 5 <= line.length; start += 1) {
      const window = line.slice(start, start + 5);
      if (!window.some((cell) => sameCell(cell, placed))) continue;
      if ([...existing, ...accepted].some((other) => overlap(window, other) > 1)) continue;
      accepted.push(window);
    }
  }

  return accepted.map((cells) => ({ teamId, cells }));
}

/** The longest unbroken team-owned run through `cell` along `direction`. */
function lineThrough(
  chips: readonly (readonly (TeamId | null)[])[],
  cell: Coord,
  direction: Coord,
  teamId: TeamId,
): Coord[] {
  const owned = (c: Coord) => onBoard(c) && (isCorner(c) || chips[c.row]![c.col] === teamId);

  const line: Coord[] = [cell];
  for (const sign of [-1, 1]) {
    let next = step(cell, direction, sign);
    while (owned(next)) {
      if (sign === -1) line.unshift(next);
      else line.push(next);
      next = step(next, direction, sign);
    }
  }
  return line;
}

const step = (cell: Coord, direction: Coord, sign: number): Coord => ({
  row: cell.row + direction.row * sign,
  col: cell.col + direction.col * sign,
});

const overlap = (a: readonly Coord[], b: readonly Coord[]): number =>
  a.filter((cell) => b.some((other) => sameCell(cell, other))).length;

/* ---------------------------------------------------------------- queries */

export const sameCell = (a: Coord, b: Coord): boolean => a.row === b.row && a.col === b.col;

export const onBoard = (cell: Coord): boolean =>
  Number.isInteger(cell?.row) &&
  Number.isInteger(cell?.col) &&
  cell.row >= 0 &&
  cell.row < BOARD_SIZE &&
  cell.col >= 0 &&
  cell.col < BOARD_SIZE;

/** True when this cell belongs to any completed sequence, whoever owns it. */
export function isLocked(state: SequenceState, cell: Coord): boolean {
  return state.completed.some((seq) => seq.cells.some((c) => sameCell(c, cell)));
}

/** Both printed spaces taken. Jacks are never dead — they always have a use. */
export function isDeadCard(state: SequenceState, card: CardId): boolean {
  if (isTwoEyedJack(card) || isOneEyedJack(card)) return false;
  return cellsForCard(card).every((cell) => state.chips[cell.row]![cell.col] !== null);
}

export function sequencesWonBy(state: SequenceState, teamId: TeamId): number {
  return state.completed.filter((seq) => seq.teamId === teamId).length;
}

function winningTeam(state: SequenceState): TeamId | null {
  return state.teamIds.find((teamId) => sequencesWonBy(state, teamId) >= state.sequencesToWin) ?? null;
}

/* -------------------------------------------------------------- internals */

function withChip(
  chips: readonly (readonly (TeamId | null)[])[],
  cell: Coord,
  value: TeamId | null,
): (TeamId | null)[][] {
  return chips.map((row, r) => (r === cell.row ? row.map((v, c) => (c === cell.col ? value : v)) : [...row]));
}

/** Discards `card` and draws a replacement, keeping the turn where it is. */
function replaceCard(state: SequenceState, playerId: PlayerId, card: CardId): SequenceState {
  const without = {
    ...state,
    hands: { ...state.hands, [playerId]: removeOne(state.hands[playerId] ?? [], card) },
    discards: [...state.discards, card],
  };
  return drawUpTo(without, playerId);
}

/**
 * Draws back up to the hand size. When the shoe empties the discards are
 * reshuffled into a new one, which is what the rulebook says to do — and is why
 * the cards can never actually run out, so there is no draw to detect. Note this
 * can legitimately hand back a second copy of the card just discarded: there are
 * two decks in play, and the pile it came from is the pile being reshuffled.
 */
function drawUpTo(state: SequenceState, playerId: PlayerId): SequenceState {
  let deck = state.deck;
  let discards = state.discards;
  let reshuffles = state.reshuffles;
  const hand = [...(state.hands[playerId] ?? [])];

  while (hand.length < state.handSize) {
    if (deck.length === 0) {
      if (discards.length === 0) break;
      reshuffles += 1;
      deck = shuffle(discards, rngFrom(`${state.seed}:${reshuffles}`));
      discards = [];
    }
    hand.push(deck[deck.length - 1]!);
    deck = deck.slice(0, -1);
  }

  return { ...state, deck, discards, reshuffles, hands: { ...state.hands, [playerId]: hand } };
}

function endTurn(state: SequenceState): SequenceState {
  return { ...state, turn: (state.turn + 1) % state.players.length, exchangedThisTurn: false };
}

function removeOne(hand: readonly CardId[], card: CardId): CardId[] {
  const index = hand.indexOf(card);
  return index === -1 ? [...hand] : [...hand.slice(0, index), ...hand.slice(index + 1)];
}
