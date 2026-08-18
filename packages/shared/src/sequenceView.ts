/**
 * The masked Sequence state a client is allowed to see — the shape that Phase 2's
 * `GameModule.getStateFor(playerId)` returns and that the board UI renders today.
 *
 * Masking rule: `hand` is only ever *your* cards. Everyone else appears as a
 * `handCount`, never as cards.
 */

import type { PlayerId, TeamId } from "./types";
import { BOARD_SIZE, cellsForCard, isCorner, isOneEyedJack, isTwoEyedJack } from "./sequenceBoard";
import type { CardId, Coord } from "./sequenceBoard";

export interface SequencePlayerView {
  id: PlayerId;
  name: string;
  teamId: TeamId;
  colorIndex: number;
  /** How many cards they hold. Their actual cards are never sent. */
  handCount: number;
}

/*
 * Note what isn't here: whether a player is connected. Presence belongs to the
 * room layer, which already tracks it — the game module has no business knowing.
 */

export interface SequenceTeamView {
  id: TeamId;
  label: string;
  colorIndex: number;
  sequencesWon: number;
}

/** A completed run of five. Cells may be shared with another sequence. */
export interface CompletedSequenceView {
  teamId: TeamId;
  cells: Coord[];
}

export interface SequenceGameView {
  /** Chip owner per cell as a team colorIndex; null = empty. Row-major 10x10. */
  chips: readonly (readonly (number | null)[])[];
  /** Your hand, in full. */
  hand: readonly CardId[];
  /** Cards of yours whose board cells are both taken — playable only as a discard. */
  deadCards: readonly CardId[];
  players: readonly SequencePlayerView[];
  teams: readonly SequenceTeamView[];
  completedSequences: readonly CompletedSequenceView[];
  turnPlayerId: PlayerId;
  youId: PlayerId;
  /** Cards left in the shoe, for the "deck" readout. */
  deckCount: number;
  sequencesToWin: number;
  /** Highlighted so you can see what the last player did. */
  lastPlaced: Coord | null;
  /** false once you've used this turn's one dead-card exchange. */
  canExchange: boolean;
  winnerTeamId: TeamId | null;
}

/** The chip on a cell as a team colorIndex, or null when the cell is empty. */
export function chipAt(view: SequenceGameView, { row, col }: Coord): number | null {
  return view.chips[row]?.[col] ?? null;
}

/** Cells locked into a completed sequence — a one-eyed jack may not remove these. */
export function lockedCells(view: SequenceGameView): Set<string> {
  const locked = new Set<string>();
  for (const seq of view.completedSequences) {
    for (const cell of seq.cells) locked.add(`${cell.row},${cell.col}`);
  }
  return locked;
}

/**
 * Which cells a card could target, given the board as the viewer sees it.
 *
 * Pure and I/O-free, so it is both the client's "what can I tap" highlight and
 * (in Phase 2) the server's own legality check — one rule, not two that drift.
 * It answers only "is this cell a legal target for this card"; whose turn it is
 * and whether the player really holds the card stay the caller's business.
 */
export function legalTargets(view: SequenceGameView, card: CardId): Coord[] {
  const you = view.players.find((player) => player.id === view.youId);
  if (!you) return [];

  const empty = (cell: Coord) => chipAt(view, cell) === null;

  if (isTwoEyedJack(card)) {
    // Wild: any open cell. Corners are already chips-free wilds, never targets.
    return allCells().filter((cell) => !isCorner(cell) && empty(cell));
  }

  if (isOneEyedJack(card)) {
    const locked = lockedCells(view);
    return allCells().filter(
      (cell) =>
        !isCorner(cell) &&
        chipAt(view, cell) !== null &&
        chipAt(view, cell) !== you.colorIndex &&
        !locked.has(`${cell.row},${cell.col}`),
    );
  }

  return cellsForCard(card).filter(empty);
}

/** True when both printed cells for a card are taken — a dead card. */
export function isDeadCard(view: SequenceGameView, card: CardId): boolean {
  if (isTwoEyedJack(card) || isOneEyedJack(card)) return false;
  return legalTargets(view, card).length === 0;
}

function allCells(): Coord[] {
  const cells: Coord[] = [];
  for (let row = 0; row < BOARD_SIZE; row += 1) {
    for (let col = 0; col < BOARD_SIZE; col += 1) cells.push({ row, col });
  }
  return cells;
}

/**
 * What a client asks the server to do. The server re-derives legality from its
 * own state — this is an *intent*, never an instruction.
 *
 * `discard` is the official dead-card exchange: it swaps one unplayable card for
 * a fresh one and does NOT end your turn (you still have to play a card).
 */
export type SequenceMove =
  | { type: "play"; card: CardId; cell: Coord }
  | { type: "discard"; card: CardId };
