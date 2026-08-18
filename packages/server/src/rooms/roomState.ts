/**
 * Pure room-state transitions. No sockets, no timers, no db, no randomness —
 * every function takes a state and returns a new one, which is what makes the
 * lobby rules unit-testable in isolation from the networking layer.
 *
 * The roster is teams-of-members (built by dragging players around the lobby);
 * turn order is *derived* from those teams, never arranged by hand.
 */
import {
  describeRoster,
  err,
  findGameMeta,
  MAX_CHAT_HISTORY,
  normalizeName,
  ok,
  teamCapacity,
  validateRoster,
} from "@gamezone/shared";
import type {
  ChatMessage,
  GameMeta,
  Member,
  PlayerId,
  PublicMember,
  Result,
  RoomConfig,
  RoomState,
  RoomView,
  SeatingSlot,
  TeamId,
  TeamState,
  TeamView,
} from "@gamezone/shared";

interface CreateRoomArgs {
  code: string;
  config: RoomConfig;
  at: number;
}

export function createRoom({ code, config, at }: CreateRoomArgs): RoomState {
  const meta = findGameMeta(config.gameId);
  const teamCount = meta?.defaultTeams ?? 2;

  return {
    code,
    createdAt: at,
    hostId: null,
    status: "lobby",
    config,
    members: {},
    teams: Array.from({ length: teamCount }, (_, i) => ({ id: i, memberIds: [] })),
    nextTeamId: teamCount,
    chat: [],
    game: null,
  };
}

interface AddMemberArgs {
  id: PlayerId;
  name: string;
  token: string;
  at: number;
  /** true = stay off the teams and watch. */
  asSpectator?: boolean;
}

export function addMember(state: RoomState, args: AddMemberArgs): Result<RoomState> {
  if (state.members[args.id]) return err("That player is already in the room.");
  const name = normalizeName(args.name);
  if (!name) return err("Pick a display name first.");

  const member: Member = {
    id: args.id,
    name: uniqueName(state, name),
    token: args.token,
    connected: true,
    joinedAt: args.at,
  };

  let next: RoomState = {
    ...state,
    hostId: state.hostId ?? member.id,
    members: { ...state.members, [member.id]: member },
  };

  // New arrivals land on the smallest team that still has room, so a fresh room
  // fills up sensibly without anyone dragging anything.
  if (!args.asSpectator && next.status === "lobby") {
    // In individual games a newcomer needs a team of their own, so make one.
    const meta = findGameMeta(next.config.gameId);
    if (meta?.maxTeamSize === 1 && smallestOpenTeam(next) === null) {
      const grown = addTeam(next);
      if (grown.ok) next = grown.value;
    }
    const target = smallestOpenTeam(next);
    if (target !== null) {
      const assigned = assignMember(next, member.id, target);
      if (assigned.ok) next = assigned.value;
    }
  }
  return ok(next);
}

/** Marks an existing member online again, e.g. after a page reload. */
export function setConnected(state: RoomState, id: PlayerId, connected: boolean): Result<RoomState> {
  const member = state.members[id];
  if (!member) return err("You are not in this room.");
  return ok({ ...state, members: { ...state.members, [id]: { ...member, connected } } });
}

export function renameMember(state: RoomState, id: PlayerId, rawName: unknown): Result<RoomState> {
  const member = state.members[id];
  if (!member) return err("You are not in this room.");
  const name = normalizeName(rawName);
  if (!name) return err("That name is empty.");
  if (name === member.name) return ok(state);
  return ok({
    ...state,
    members: { ...state.members, [id]: { ...member, name: uniqueName(state, name, id) } },
  });
}

export function removeMember(state: RoomState, id: PlayerId): Result<RoomState> {
  if (!state.members[id]) return err("You are not in this room.");

  const members = { ...state.members };
  delete members[id];
  const teams = withoutMember(state.teams, id);
  const hostId = state.hostId === id ? nextHost(members, teams) : state.hostId;

  return ok({ ...state, members, teams, hostId });
}

/**
 * The drag-and-drop primitive: move `id` onto `teamId` (at `index`), or off the
 * teams entirely when `teamId` is null.
 */
export function assignMember(
  state: RoomState,
  id: PlayerId,
  rawTeamId: TeamId | null,
  rawIndex?: unknown,
): Result<RoomState> {
  const member = state.members[id];
  if (!member) return err("That player is not in this room.");
  if (state.status !== "lobby") return err("The game has already started.");

  if (rawTeamId === null) {
    if (teamIdOf(state, id) === null) return ok(state);
    return ok({ ...state, teams: withoutMember(state.teams, id) });
  }

  if (typeof rawTeamId !== "number" || !Number.isInteger(rawTeamId)) {
    return err("That team does not exist.");
  }
  const target = state.teams.find((team) => team.id === rawTeamId);
  if (!target) return err("That team does not exist.");

  const meta = findGameMeta(state.config.gameId);
  if (!meta) return err("Unknown game.");

  const alreadyHere = target.memberIds.includes(id);
  const capacity = teamCapacity(meta, state.teams.length);
  if (!alreadyHere && target.memberIds.length >= capacity) {
    return capacity === 1
      ? err(`${meta.name} is played individually — that team is taken.`)
      : err(`That team is full (${capacity} players).`);
  }

  const stripped = withoutMember(state.teams, id);
  const teams = stripped.map((team) => {
    if (team.id !== rawTeamId) return team;
    const index =
      typeof rawIndex === "number" && Number.isInteger(rawIndex)
        ? Math.max(0, Math.min(rawIndex, team.memberIds.length))
        : team.memberIds.length;
    const memberIds = [...team.memberIds];
    memberIds.splice(index, 0, id);
    return { ...team, memberIds };
  });

  return ok({ ...state, teams });
}

export function addTeam(state: RoomState): Result<RoomState> {
  if (state.status !== "lobby") return err("The game has already started.");
  const meta = findGameMeta(state.config.gameId);
  if (!meta) return err("Unknown game.");
  if (state.teams.length >= meta.maxTeams) {
    return err(`${meta.name} allows at most ${meta.maxTeams} teams.`);
  }
  return ok({
    ...state,
    teams: [...state.teams, { id: state.nextTeamId, memberIds: [] }],
    nextTeamId: state.nextTeamId + 1,
  });
}

/** Removing a team sends its members back to the spectators, never out of the room. */
export function removeTeam(state: RoomState, teamId: TeamId): Result<RoomState> {
  if (state.status !== "lobby") return err("The game has already started.");
  const meta = findGameMeta(state.config.gameId);
  if (!meta) return err("Unknown game.");
  if (!state.teams.some((team) => team.id === teamId)) return err("That team does not exist.");
  if (state.teams.length <= meta.minTeams) {
    return err(`${meta.name} needs at least ${meta.minTeams} teams.`);
  }

  return ok({ ...state, teams: state.teams.filter((team) => team.id !== teamId) });
}

/**
 * Host-only game switch. Team shape is rebuilt to fit the new game's rules —
 * individual games explode teams into one player each, and the team count is
 * pulled into range — rather than leaving an impossible roster behind.
 */
export function configureRoom(state: RoomState, config: RoomConfig): Result<RoomState> {
  if (state.status !== "lobby") return err("The game has already started.");
  const meta = findGameMeta(config.gameId);
  if (!meta) return err("Unknown game.");
  if (config.gameId === state.config.gameId) return ok(state);

  return ok(reshapeTeams({ ...state, config }, meta));
}

function reshapeTeams(state: RoomState, meta: GameMeta): RoomState {
  const assigned = state.teams.flatMap((team) => team.memberIds);
  let nextTeamId = state.nextTeamId;
  let teams: TeamState[];

  if (meta.maxTeamSize === 1) {
    // Individual game: one team per player, padded up to the minimum team count.
    teams = assigned.slice(0, meta.maxPlayers).map((id) => ({ id: nextTeamId++, memberIds: [id] }));
    while (teams.length < meta.minTeams) teams.push({ id: nextTeamId++, memberIds: [] });
  } else if (fitsGame(state.teams, meta)) {
    // The roster is already legal for the new game, so leave it alone: whatever
    // the players arranged by hand is more meaningful than anything we'd derive.
    teams = state.teams.map((team) => ({ ...team }));
  } else {
    // Re-pack everyone into a team count the new game can actually play, keeping
    // as many players at the table as possible instead of truncating teams.
    const teamCount = chooseTeamCount(meta, assigned.length, state.teams.length);
    const capacity = teamCapacity(meta, teamCount);
    const buckets: PlayerId[][] = Array.from({ length: teamCount }, () => []);
    for (const id of assigned) {
      const target = buckets.filter((bucket) => bucket.length < capacity).sort((a, b) => a.length - b.length)[0];
      target?.push(id);
    }
    teams = buckets.map((memberIds, i) => ({ id: state.teams[i]?.id ?? nextTeamId++, memberIds }));
  }

  // Anyone who no longer has a place simply ends up in the spectators.
  return { ...state, teams, nextTeamId };
}

/** True when this team layout is already playable for `meta`. */
function fitsGame(teams: TeamState[], meta: GameMeta): boolean {
  if (teams.length < meta.minTeams || teams.length > meta.maxTeams) return false;
  const capacity = teamCapacity(meta, teams.length);
  return teams.every((team) => team.memberIds.length <= capacity);
}

/**
 * How many teams to build for `players`. When a game demands equal teams, prefer
 * a count that divides the head count exactly — landing on a legal roster beats
 * preserving the old team count.
 */
function chooseTeamCount(meta: GameMeta, players: number, current: number): number {
  const candidates: number[] = [];
  for (let n = meta.minTeams; n <= meta.maxTeams; n++) candidates.push(n);

  if (meta.requireEqualTeams && players > 0) {
    const even = candidates.filter(
      (n) => players % n === 0 && players / n <= teamCapacity(meta, n),
    );
    if (even.length > 0) {
      // Closest to the current count, preferring fewer teams on a tie.
      return even.sort((a, b) => Math.abs(a - current) - Math.abs(b - current) || a - b)[0]!;
    }
  }
  return Math.min(Math.max(current, meta.minTeams), meta.maxTeams);
}

export function appendChat(state: RoomState, message: ChatMessage): RoomState {
  const chat = [...state.chat, message];
  return {
    ...state,
    chat: chat.length > MAX_CHAT_HISTORY ? chat.slice(chat.length - MAX_CHAT_HISTORY) : chat,
  };
}

export function setStatus(state: RoomState, status: RoomState["status"]): RoomState {
  return { ...state, status };
}

/* ------------------------------------------------------------------ queries */

export function teamIdOf(state: RoomState, id: PlayerId): TeamId | null {
  return state.teams.find((team) => team.memberIds.includes(id))?.id ?? null;
}

export function teamSizes(state: RoomState): number[] {
  return state.teams.map((team) => team.memberIds.length);
}

function playerIds(state: RoomState): PlayerId[] {
  return state.teams.flatMap((team) => team.memberIds);
}

export function playerCount(state: RoomState): number {
  return playerIds(state).length;
}

export function memberCount(state: RoomState): number {
  return Object.keys(state.members).length;
}

/**
 * Turn order, interleaved across teams: the rulebook requires teammates to
 * alternate positions around the table, so we deal one player per team per pass.
 */
export function seatingOrder(state: RoomState): SeatingSlot[] {
  const depth = Math.max(0, ...state.teams.map((team) => team.memberIds.length));
  const order: SeatingSlot[] = [];
  for (let round = 0; round < depth; round++) {
    state.teams.forEach((team, colorIndex) => {
      const id = team.memberIds[round];
      if (!id) return;
      order.push({
        playerId: id,
        name: state.members[id]?.name ?? "player",
        teamId: team.id,
        colorIndex,
      });
    });
  }
  return order;
}

/**
 * Why the host can't press Start yet, or null when they can.
 * Roster problems are reported before "not implemented yet" so the lobby stays
 * useful while a game module is still being built.
 */
export function startBlockedReason(
  state: RoomState,
  opts: { moduleRegistered: boolean },
): string | null {
  if (state.status !== "lobby") return "The game is already under way.";

  const meta = findGameMeta(state.config.gameId);
  if (!meta) return "Unknown game.";

  const rosterProblem = validateRoster(meta, teamSizes(state));
  if (rosterProblem) return rosterProblem;

  if (!playerIds(state).every((id) => state.members[id]?.connected)) {
    return "Waiting for players to reconnect.";
  }
  if (!opts.moduleRegistered) {
    return `${meta.name} isn't implemented yet — coming in the next phase.`;
  }
  return null;
}

/** Projects authoritative state down to what a given viewer may see. */
export function toRoomView(
  state: RoomState,
  viewerId: PlayerId,
  opts: { moduleRegistered: boolean; gameView?: unknown },
): RoomView {
  const meta = findGameMeta(state.config.gameId);
  const blocked = startBlockedReason(state, opts);
  const order = seatingOrder(state);
  const seatIndexById = new Map(order.map((slot, index) => [slot.playerId, index]));

  const teams: TeamView[] = state.teams.map((team, colorIndex) => ({
    id: team.id,
    label: `Team ${colorIndex + 1}`,
    colorIndex,
    capacity: meta ? teamCapacity(meta, state.teams.length) : team.memberIds.length,
    members: team.memberIds
      .map((id) => state.members[id])
      .filter((member): member is Member => member !== undefined)
      .map((member) => toPublicMember(state, member, team.id, seatIndexById.get(member.id) ?? null)),
  }));

  const assigned = new Set(playerIds(state));

  return {
    code: state.code,
    status: state.status,
    config: state.config,
    hostId: state.hostId,
    youId: viewerId,
    teams,
    spectators: Object.values(state.members)
      .filter((member) => !assigned.has(member.id))
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((member) => toPublicMember(state, member, null, null)),
    playerCount: assigned.size,
    canStart: blocked === null,
    startBlockedReason: blocked,
    canAddTeam: meta ? state.teams.length < meta.maxTeams : false,
    canRemoveTeam: meta ? state.teams.length > meta.minTeams : false,
    gameSummary: describeRoster(state.config.gameId, teamSizes(state)),
    gameView: opts.gameView ?? null,
  };
}

function toPublicMember(
  state: RoomState,
  member: Member,
  teamId: TeamId | null,
  seatIndex: number | null,
): PublicMember {
  // Note the absent `token`: masking happens here so it cannot leak by accident.
  return {
    id: member.id,
    name: member.name,
    connected: member.connected,
    teamId,
    seatIndex,
    isHost: state.hostId === member.id,
  };
}

/* ------------------------------------------------------------------ internals */

function withoutMember(teams: TeamState[], id: PlayerId): TeamState[] {
  return teams.map((team) =>
    team.memberIds.includes(id)
      ? { ...team, memberIds: team.memberIds.filter((memberId) => memberId !== id) }
      : team,
  );
}

/** The emptiest team with room left, or null when every team is full. */
function smallestOpenTeam(state: RoomState): TeamId | null {
  const meta = findGameMeta(state.config.gameId);
  if (!meta) return null;
  const capacity = teamCapacity(meta, state.teams.length);
  const open = state.teams.filter((team) => team.memberIds.length < capacity);
  if (open.length === 0) return null;
  return open.reduce((best, team) => (team.memberIds.length < best.memberIds.length ? team : best)).id;
}

/** Prefers a player on a team, and a connected one, so the host is someone active. */
function nextHost(members: Record<PlayerId, Member>, teams: TeamState[]): PlayerId | null {
  const assigned = new Set(teams.flatMap((team) => team.memberIds));
  const rank = (m: Member) => (assigned.has(m.id) ? 0 : 1) + (m.connected ? 0 : 2);
  return (
    Object.values(members)
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .sort((a, b) => rank(a) - rank(b))[0]?.id ?? null
  );
}

/** "Sam" joining a room that already has a Sam becomes "Sam (2)". */
function uniqueName(state: RoomState, name: string, exceptId?: PlayerId): string {
  const taken = new Set(
    Object.values(state.members)
      .filter((m) => m.id !== exceptId)
      .map((m) => m.name.toLowerCase()),
  );
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; n < 50; n++) {
    const candidate = `${name} (${n})`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return name;
}
