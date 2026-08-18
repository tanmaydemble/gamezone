import { describe, expect, it } from "vitest";
import type { RoomConfig, RoomState } from "@gamezone/shared";
import {
  addMember,
  addTeam,
  appendChat,
  assignMember,
  configureRoom,
  createRoom,
  playerCount,
  removeMember,
  removeTeam,
  renameMember,
  seatingOrder,
  setConnected,
  startBlockedReason,
  teamIdOf,
  teamSizes,
  toRoomView,
} from "./roomState.js";
import { systemMessage } from "./chat.js";

const config = (gameId = "sequence"): RoomConfig => ({ gameId });

function room(gameId = "sequence"): RoomState {
  return createRoom({ code: "ABCDE", config: config(gameId), at: 1_000 });
}

type Transition = { ok: true; value: RoomState } | { ok: false; error: string };

function unwrap(result: Transition): RoomState {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** Adds a member and unwraps, so tests read as a sequence of successful actions. */
function join(state: RoomState, id: string, name: string, asSpectator = false): RoomState {
  return unwrap(addMember(state, { id, name, token: `tok-${id}`, at: 1_000, asSpectator }));
}

/** Fills a room with `n` players named p1..pn. */
function withPlayers(state: RoomState, n: number): RoomState {
  let next = state;
  for (let i = 1; i <= n; i++) next = join(next, `p${i}`, `P${i}`);
  return next;
}

const names = (state: RoomState): string[][] =>
  state.teams.map((team) => team.memberIds.map((id) => state.members[id]?.name ?? "?"));

describe("joining a room", () => {
  it("opens with the game's default number of empty teams", () => {
    expect(room().teams).toHaveLength(2);
    expect(room("catan").teams).toHaveLength(3);
  });

  it("makes the first member the host and puts them on team 1", () => {
    const state = join(room(), "p1", "Sam");
    expect(state.hostId).toBe("p1");
    expect(teamIdOf(state, "p1")).toBe(0);
  });

  it("drops each new player onto the emptiest team", () => {
    expect(names(withPlayers(room(), 5))).toEqual([
      ["P1", "P3", "P5"],
      ["P2", "P4"],
    ]);
  });

  it("honours an explicit spectator join", () => {
    const state = join(room(), "p1", "Sam", true);
    expect(teamSizes(state)).toEqual([0, 0]);
    expect(toRoomView(state, "p1", { moduleRegistered: true }).spectators.map((s) => s.name)).toEqual(["Sam"]);
  });

  it("leaves overflow players as spectators once every team is full", () => {
    // Sequence caps at 12 players, so 2 teams hold 6 each.
    const state = withPlayers(room(), 13);
    expect(playerCount(state)).toBe(12);
    expect(teamIdOf(state, "p13")).toBeNull();
  });

  it("disambiguates duplicate display names", () => {
    const state = join(join(room(), "p1", "Sam"), "p2", "sam");
    expect(state.members["p2"]?.name).toBe("sam (2)");
  });

  it("rejects an empty name and a duplicate player id", () => {
    expect(addMember(room(), { id: "p1", name: "  ", token: "t", at: 1 })).toMatchObject({ ok: false });
    const state = join(room(), "p1", "Sam");
    expect(addMember(state, { id: "p1", name: "Sam", token: "t", at: 1 })).toMatchObject({ ok: false });
  });
});

describe("dragging players between teams", () => {
  it("moves a player to another team without leaving a ghost behind", () => {
    const state = unwrap(assignMember(withPlayers(room(), 2), "p2", 0));
    expect(names(state)).toEqual([["P1", "P2"], []]);
  });

  it("honours the drop position within the target team", () => {
    let state = withPlayers(room(), 4); // [P1,P3] [P2,P4]
    state = unwrap(assignMember(state, "p4", 0, 1));
    expect(names(state)).toEqual([["P1", "P4", "P3"], ["P2"]]);
  });

  it("clamps an out-of-range drop position instead of failing", () => {
    const state = unwrap(assignMember(withPlayers(room(), 2), "p2", 0, 99));
    expect(names(state)).toEqual([["P1", "P2"], []]);
  });

  it("moves a player to the spectators", () => {
    const state = unwrap(assignMember(withPlayers(room(), 2), "p2", null));
    expect(teamIdOf(state, "p2")).toBeNull();
    expect(state.members["p2"]).toBeDefined();
  });

  it("is a no-op when dropping a player back where they already are", () => {
    const state = withPlayers(room(), 2);
    expect(names(unwrap(assignMember(state, "p2", 1)))).toEqual(names(state));
  });

  it("rejects an unknown team, an unknown player and garbage payloads", () => {
    const state = withPlayers(room(), 2);
    expect(assignMember(state, "p1", 9)).toMatchObject({ ok: false });
    expect(assignMember(state, "ghost", 0)).toMatchObject({ ok: false });
    expect(assignMember(state, "p1", "x" as unknown as number)).toMatchObject({ ok: false });
  });

  it("refuses to overfill a team", () => {
    let state = withPlayers(room(), 12);
    // 12 players over 2 teams = 6 each; team 1 has no room for a 7th.
    expect(assignMember(state, "p2", 0)).toMatchObject({ ok: false, error: "That team is full (6 players)." });
    // A third team drops capacity to 4, so the sixes are now over-full: the
    // roster check (not the per-team capacity check) is what explains it.
    state = unwrap(addTeam(state));
    state = unwrap(assignMember(state, "p2", state.teams[2]!.id));
    expect(startBlockedReason(state, { moduleRegistered: true })).toBe(
      "Teams must be the same size. Move 3 players from Team 1 to Team 3.",
    );
  });

  it("reports individual games as one-per-team rather than 'full'", () => {
    const state = withPlayers(room("uno"), 2);
    expect(assignMember(state, "p2", 0)).toMatchObject({
      ok: false,
      error: "Uno is played individually — that team is taken.",
    });
  });

  it("refuses to shuffle the roster once the game is under way", () => {
    const state = { ...withPlayers(room(), 2), status: "in-game" as const };
    expect(assignMember(state, "p2", 0)).toMatchObject({ ok: false });
  });
});

describe("adding and removing teams", () => {
  it("adds a third team but not a fourth for Sequence", () => {
    const state = unwrap(addTeam(withPlayers(room(), 2)));
    expect(state.teams).toHaveLength(3);
    expect(addTeam(state)).toMatchObject({ ok: false, error: "Sequence allows at most 3 teams." });
  });

  it("gives new teams stable ids that survive a removal", () => {
    let state = unwrap(addTeam(room()));
    expect(state.teams.map((t) => t.id)).toEqual([0, 1, 2]);
    state = unwrap(removeTeam(state, 1));
    expect(state.teams.map((t) => t.id)).toEqual([0, 2]);
    // Labels are positional, so team id 2 is displayed as "Team 2".
    expect(toRoomView(state, "x", { moduleRegistered: true }).teams.map((t) => t.label)).toEqual([
      "Team 1",
      "Team 2",
    ]);
  });

  it("keeps Sequence at two teams minimum", () => {
    expect(removeTeam(room(), 0)).toMatchObject({ ok: false, error: "Sequence needs at least 2 teams." });
  });

  it("sends a removed team's players to the spectators, not out of the room", () => {
    let state = unwrap(addTeam(withPlayers(room(), 3)));
    state = unwrap(assignMember(state, "p3", 2));
    state = unwrap(removeTeam(state, 2));
    expect(teamIdOf(state, "p3")).toBeNull();
    expect(state.members["p3"]).toBeDefined();
  });

  it("rejects removing a team that doesn't exist", () => {
    expect(removeTeam(unwrap(addTeam(room())), 42)).toMatchObject({ ok: false });
  });
});

describe("turn order", () => {
  it("interleaves teammates, as the rulebook requires", () => {
    const state = withPlayers(room(), 6);
    expect(names(state)).toEqual([
      ["P1", "P3", "P5"],
      ["P2", "P4", "P6"],
    ]);
    expect(seatingOrder(state).map((slot) => slot.name)).toEqual(["P1", "P2", "P3", "P4", "P5", "P6"]);
  });

  it("alternates every third player with three teams", () => {
    let state = unwrap(addTeam(room()));
    state = withPlayers(state, 6);
    expect(seatingOrder(state).map((slot) => slot.colorIndex)).toEqual([0, 1, 2, 0, 1, 2]);
  });

  it("skips gaps when teams are uneven", () => {
    const state = withPlayers(room(), 3);
    expect(seatingOrder(state).map((slot) => slot.name)).toEqual(["P1", "P2", "P3"]);
  });
});

describe("leaving", () => {
  it("frees the spot and hands the host role to another player", () => {
    let state = join(withPlayers(room(), 2), "p3", "Watcher", true);
    state = unwrap(removeMember(state, "p1"));
    expect(names(state)).toEqual([[], ["P2"]]);
    expect(state.hostId).toBe("p2");
  });

  it("prefers a connected player when reassigning the host", () => {
    let state = withPlayers(room(), 3);
    state = unwrap(setConnected(state, "p2", false));
    state = unwrap(removeMember(state, "p1"));
    expect(state.hostId).toBe("p3");
  });

  it("reports an error for someone who was never in the room", () => {
    expect(removeMember(room(), "ghost")).toMatchObject({ ok: false });
  });
});

describe("switching games", () => {
  it("explodes teams into one player each for an individual game", () => {
    const state = unwrap(configureRoom(withPlayers(room(), 4), config("uno")));
    expect(teamSizes(state)).toEqual([1, 1, 1, 1]);
    expect(playerCount(state)).toBe(4);
  });

  it("pads up to the new game's minimum team count", () => {
    const state = unwrap(configureRoom(withPlayers(room(), 2), config("catan")));
    expect(state.teams).toHaveLength(3);
    expect(teamSizes(state)).toEqual([1, 1, 0]);
  });

  it("gives each newcomer their own team in an individual game", () => {
    const state = withPlayers(room("uno"), 5);
    expect(teamSizes(state)).toEqual([1, 1, 1, 1, 1]);
    expect(startBlockedReason(state, { moduleRegistered: true })).toBeNull();
  });

  it("stops adding teams at the game's maximum", () => {
    const state = withPlayers(room("catan"), 6);
    expect(teamSizes(state)).toEqual([1, 1, 1, 1]);
    expect(playerCount(state)).toBe(4);
  });

  it("drops players who no longer fit to the spectators", () => {
    // Catan seats 4; the other six become spectators rather than vanishing.
    const state = unwrap(configureRoom(withPlayers(room("uno"), 10), config("catan")));
    expect(playerCount(state)).toBe(4);
    expect(Object.keys(state.members)).toHaveLength(10);
    expect(teamIdOf(state, "p10")).toBeNull();
  });

  it("re-packs individual players into equal teams for Sequence", () => {
    // Four Uno players (one team each) become a clean 2v2, nobody sidelined.
    const uno = withPlayers(room("uno"), 4);
    const state = unwrap(configureRoom(uno, config("sequence")));
    expect(teamSizes(state)).toEqual([2, 2]);
    expect(playerCount(state)).toBe(4);
    expect(startBlockedReason(state, { moduleRegistered: true })).toBeNull();
  });

  it("picks a team count that divides the head count evenly", () => {
    // Nine players can't be 2 equal teams, so Sequence gets 3 teams of 3.
    const state = unwrap(configureRoom(withPlayers(room("uno"), 9), config("sequence")));
    expect(teamSizes(state)).toEqual([3, 3, 3]);
  });

  it("rejects an unknown game and no-ops on the current one", () => {
    const state = withPlayers(room(), 2);
    expect(configureRoom(state, config("chess"))).toMatchObject({ ok: false });
    expect(unwrap(configureRoom(state, config("sequence")))).toBe(state);
  });
});

describe("start gating", () => {
  const readyRoom = (players: number): RoomState => withPlayers(room(), players);

  it("clears once the roster is legal and the module exists", () => {
    expect(startBlockedReason(readyRoom(4), { moduleRegistered: true })).toBeNull();
  });

  it("blocks unequal teams with an actionable instruction", () => {
    const state = unwrap(assignMember(readyRoom(4), "p2", 0));
    expect(startBlockedReason(state, { moduleRegistered: true })).toBe(
      "Teams must be the same size. Move 1 player from Team 1 to Team 2.",
    );
  });

  it("blocks an empty team", () => {
    let state = unwrap(addTeam(readyRoom(4)));
    expect(startBlockedReason(state, { moduleRegistered: true })).toBe(
      "Team 3 is empty — drag someone in or remove the team.",
    );
    state = unwrap(removeTeam(state, state.teams[2]!.id));
    expect(startBlockedReason(state, { moduleRegistered: true })).toBeNull();
  });

  it("blocks a lone player", () => {
    expect(startBlockedReason(readyRoom(1), { moduleRegistered: true })).toMatch(/is empty/);
  });

  it("blocks while a player is still disconnected", () => {
    const state = unwrap(setConnected(readyRoom(4), "p2", false));
    expect(startBlockedReason(state, { moduleRegistered: true })).toMatch(/reconnect/);
  });

  it("reports the missing game module last, once the table itself is fine", () => {
    expect(startBlockedReason(readyRoom(4), { moduleRegistered: false })).toBe(
      "Sequence isn't implemented yet — coming in the next phase.",
    );
  });

  it("blocks a game that has already started", () => {
    const state = { ...readyRoom(4), status: "in-game" as const };
    expect(startBlockedReason(state, { moduleRegistered: true })).toMatch(/already under way/);
  });
});

describe("masked view", () => {
  it("never exposes another member's auth token", () => {
    const state = withPlayers(room(), 2);
    const view = toRoomView(state, "p1", { moduleRegistered: false });
    expect(JSON.stringify(view)).not.toContain("tok-p2");
    expect(view.youId).toBe("p1");
    expect(view.gameView).toBeNull();
  });

  it("reports team capacity, add/remove affordances and the rules summary", () => {
    const view = toRoomView(withPlayers(room(), 4), "p1", { moduleRegistered: true });
    expect(view.teams.map((t) => t.capacity)).toEqual([6, 6]);
    expect(view.canAddTeam).toBe(true);
    expect(view.canRemoveTeam).toBe(false);
    expect(view.playerCount).toBe(4);
    expect(view.gameSummary).toBe("2 teams of 2 · 6 cards each · 2 sequences to win");
  });

  it("marks the host and gives every seated player a turn position", () => {
    const view = toRoomView(withPlayers(room(), 3), "p2", { moduleRegistered: true });
    expect(view.teams[0]?.members[0]).toMatchObject({ name: "P1", isHost: true, seatIndex: 0 });
    expect(view.teams[1]?.members[0]).toMatchObject({ name: "P2", seatIndex: 1 });
    expect(view.spectators).toEqual([]);
  });
});

describe("chat history", () => {
  it("keeps only the most recent messages", () => {
    let state = room();
    for (let i = 0; i < 250; i++) state = appendChat(state, systemMessage(`msg ${i}`));
    expect(state.chat).toHaveLength(200);
    expect(state.chat[0]?.body).toBe("msg 50");
  });
});

describe("renaming", () => {
  it("trims whitespace and avoids colliding with an existing name", () => {
    const state = unwrap(renameMember(withPlayers(room(), 2), "p2", "  P1  "));
    expect(state.members["p2"]?.name).toBe("P1 (2)");
  });

  it("rejects a blank rename", () => {
    expect(renameMember(withPlayers(room(), 1), "p1", "")).toMatchObject({ ok: false });
  });
});
