/**
 * Sequence as a `GameModule`. This is the only file the shell touches, and the
 * only place the authoritative state is turned into something a client may see.
 */
import { findGameMeta } from "@gamezone/shared";
import type {
  GameConfig,
  GameModule,
  GamePlayer,
  PlayerId,
  Result,
  SequenceGameView,
  SequenceMove,
  WinResult,
} from "@gamezone/shared";
import {
  applySequenceMove,
  createSequenceGame,
  isDeadCard,
  sequencesWonBy,
} from "./rules.js";
import type { SequenceState } from "./rules.js";

const meta = findGameMeta("sequence")!;

export const sequenceModule: GameModule<SequenceState, SequenceMove, SequenceGameView> = {
  meta,

  createGame(players: GamePlayer[], config: GameConfig): Result<SequenceState> {
    // The seed comes from the caller so this stays pure and replayable.
    const seed = typeof config.options.seed === "string" ? config.options.seed : "sequence";
    return createSequenceGame(players, config.teamIds, seed);
  },

  /**
   * The masking point: `playerId` gets their own hand in full and everyone else
   * only as a count. Spectators (not in `hands`) get an empty hand and see the
   * board exactly as it stands.
   */
  getStateFor(state: SequenceState, playerId: PlayerId): SequenceGameView {
    const colorOf = (teamId: number) => Math.max(0, state.teamIds.indexOf(teamId));
    const hand = state.hands[playerId] ?? [];
    const turnPlayer = state.players[state.turn];

    return {
      chips: state.chips.map((row) => row.map((teamId) => (teamId === null ? null : colorOf(teamId)))),
      hand,
      deadCards: hand.filter((card) => isDeadCard(state, card)),
      players: state.players.map((player) => ({
        id: player.id,
        name: player.name,
        teamId: player.teamId,
        colorIndex: colorOf(player.teamId),
        handCount: (state.hands[player.id] ?? []).length,
      })),
      teams: state.teamIds.map((teamId, colorIndex) => ({
        id: teamId,
        label: `Team ${colorIndex + 1}`,
        colorIndex,
        sequencesWon: sequencesWonBy(state, teamId),
      })),
      completedSequences: state.completed.map((seq) => ({ teamId: seq.teamId, cells: seq.cells })),
      turnPlayerId: turnPlayer?.id ?? "",
      youId: playerId,
      deckCount: state.deck.length,
      sequencesToWin: state.sequencesToWin,
      lastPlaced: state.lastPlaced,
      canExchange: !state.exchangedThisTurn,
      winnerTeamId: state.winnerTeamId,
    };
  },

  applyMove(state: SequenceState, playerId: PlayerId, move: SequenceMove): Result<SequenceState> {
    return applySequenceMove(state, playerId, move);
  },

  /**
   * There is no draw case: the discard pile is reshuffled whenever the shoe runs
   * out, so play always continues until a team completes its sequences.
   */
  checkWin(state: SequenceState): WinResult {
    return state.winnerTeamId === null
      ? { done: false }
      : { done: true, winningTeamId: state.winnerTeamId };
  },
};
