// Live smoke test: drives real socket clients against a running server.
// Usage: npm run dev:server, then `node packages/server/scripts/smoke.mjs`.
import { io } from "socket.io-client";

const URL = process.env.SERVER_URL ?? "http://localhost:4000";
const sockets = [];
const connect = () => {
  const s = io(URL, { transports: ["websocket"] });
  sockets.push(s);
  return s;
};
const call = (s, ev, payload) =>
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: `no ack for ${ev}` }), 5000);
    const done = (res) => {
      clearTimeout(timer);
      resolve(res ?? { ok: false, error: "empty ack" });
    };
    if (payload === undefined) s.emit(ev, done);
    else s.emit(ev, payload, done);
  });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log("•", ...a);

let failures = 0;
function check(label, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
  if (!cond) failures++;
}
setTimeout(() => {
  console.log("TIMEOUT: smoke test did not finish");
  process.exit(2);
}, 40000).unref?.();

/** Team rosters as names, e.g. [["Tanmay"],["Ada"]]. */
const roster = (view) => view.teams.map((t) => t.members.map((m) => m.name));

const host = connect();
const hostStates = [];
const hostChat = [];
host.on("room:state", (v) => hostStates.push(v));
host.on("chat:message", (m) => hostChat.push(m));
const latest = () => hostStates.at(-1);

const created = await call(host, "room:create", { name: "Tanmay", gameId: "sequence" });
check("host creates a Sequence room", created.ok, created.error);
const code = created.value.room.code;
log("room code:", code);
check("code is 5 unambiguous chars", /^[A-HJ-KM-NP-Z2-9]{5}$/.test(code), code);
check("room opens with 2 empty teams", created.value.room.teams.length === 2);
check("creator is host and on team 1", created.value.room.teams[0].members[0]?.isHost === true);
check("start blocked: team 2 is empty", /Team 2 is empty/.test(created.value.room.startBlockedReason ?? ""), created.value.room.startBlockedReason);

const rest = await (await fetch(`${URL}/api/rooms/${code}`)).json();
check("REST lookup reports team sizes", JSON.stringify(rest.teamSizes) === "[1,0]", JSON.stringify(rest));
check("REST 404s an unknown code", (await fetch(`${URL}/api/rooms/ZZZZZ`)).status === 404);
check("REST 400s a malformed code", (await fetch(`${URL}/api/rooms/nope`)).status === 400);

// --- joining ---------------------------------------------------------------
const guest = connect();
const joined = await call(guest, "room:join", { code: code.toLowerCase(), name: "Ada" });
check("guest joins with a lowercase code", joined.ok, joined.error);
check("guest lands on the emptier team", roster(joined.value.room)[1]?.[0] === "Ada", JSON.stringify(roster(joined.value.room)));
await sleep(80);
check("host was pushed a fresh state", roster(latest())[1]?.[0] === "Ada");
check("join posted a system message", hostChat.some((m) => m.kind === "system" && /Ada joined/.test(m.body)));
check("no auth token leaks into a broadcast view", !JSON.stringify(latest()).includes(created.value.token));
check("1v1 summary matches the rulebook", latest().gameSummary === "2 players head to head · 7 cards each · 2 sequences to win", latest().gameSummary);

// --- chat ------------------------------------------------------------------
check("guest sends chat", (await call(guest, "chat:send", { body: "  hello   room  " })).ok);
await sleep(80);
check("host receives normalized chat", hostChat.at(-1)?.body === "hello room", hostChat.at(-1)?.body);
check("rate limit rejects an instant second message", !(await call(guest, "chat:send", { body: "spam" })).ok);
check("empty chat is rejected", !(await call(guest, "chat:send", { body: "   " })).ok);

// --- dragging players ------------------------------------------------------
const guestId = joined.value.playerId;
check("a player can move themselves", (await call(guest, "room:assign", { playerId: guestId, teamId: 0 })).ok);
await sleep(60);
check("move is reflected for everyone", JSON.stringify(roster(latest())) === '[["Tanmay","Ada"],[]]', JSON.stringify(roster(latest())));
check("drop position is honoured", (await call(guest, "room:assign", { playerId: guestId, teamId: 0, index: 0 })).ok);
await sleep(60);
check("player inserted before the host", roster(latest())[0][0] === "Ada", JSON.stringify(roster(latest())));
check("a player cannot move someone else", !(await call(guest, "room:assign", { playerId: created.value.playerId, teamId: 1 })).ok);
check("the host can move anyone", (await call(host, "room:assign", { playerId: guestId, teamId: 1 })).ok);
check("dropping onto an unknown team fails", !(await call(guest, "room:assign", { playerId: guestId, teamId: 99 })).ok);
check("dropping to the spectators works", (await call(guest, "room:assign", { playerId: guestId, teamId: null })).ok);
await sleep(60);
check("spectator shows up unassigned", latest().spectators.some((s) => s.name === "Ada"));
await call(guest, "room:assign", { playerId: guestId, teamId: 1 });

// --- teams -----------------------------------------------------------------
check("guest cannot add a team", !(await call(guest, "room:addTeam")).ok);
check("host adds a third team", (await call(host, "room:addTeam")).ok);
await sleep(60);
check("three teams now, capacity 4 each", latest().teams.length === 3 && latest().teams[0].capacity === 4, JSON.stringify(latest().teams.map((t) => t.capacity)));
check("Sequence refuses a fourth team", !(await call(host, "room:addTeam")).ok);
check("start blocked: the new team is empty", /Team 3 is empty/.test(latest().startBlockedReason ?? ""), latest().startBlockedReason);
check("host removes the third team", (await call(host, "room:removeTeam", { teamId: latest().teams[2].id })).ok);
await sleep(60);
check("back to two teams", latest().teams.length === 2);
check("cannot go below two teams", !(await call(host, "room:removeTeam", { teamId: latest().teams[0].id })).ok);

// --- equal teams (the Sequence roster rule) --------------------------------
const extras = [];
for (const who of ["Kai", "Leo"]) {
  const s = connect();
  const res = await call(s, "room:join", { code, name: who });
  extras.push({ socket: s, ...res.value });
}
await sleep(80);
check("four players fill 2v2", JSON.stringify(latest().teams.map((t) => t.members.length)) === "[2,2]", JSON.stringify(roster(latest())));
check("2v2 summary matches the rulebook", latest().gameSummary === "2 teams of 2 · 6 cards each · 2 sequences to win", latest().gameSummary);

// Make it 3v1 and confirm the server explains the fix rather than allowing it.
await call(host, "room:assign", { playerId: extras[1].playerId, teamId: latest().teams[0].id });
await sleep(60);
check("unequal teams block the start with an instruction", /Teams must be the same size\. Move 1 player from Team 1 to Team 2\./.test(latest().startBlockedReason ?? ""), latest().startBlockedReason);
check("dragging the player back makes it 2v2 again", (await call(host, "room:assign", { playerId: extras[1].playerId, teamId: latest().teams[1].id })).ok);
await sleep(60);
check("roster is 2v2 again", JSON.stringify(latest().teams.map((t) => t.members.length)) === "[2,2]", JSON.stringify(roster(latest())));

// --- start -----------------------------------------------------------------
// Starting for real is game-smoke.mjs's job — this script stays in the lobby, so
// it only checks that the roster has stopped blocking the start.
check("a legal roster unblocks the start", latest().startBlockedReason === null, latest().startBlockedReason ?? "");
check("a non-host cannot start", !(await call(guest, "room:start")).ok);
const turns = latest().teams.flatMap((t) => t.members.map((m) => ({ name: m.name, seat: m.seatIndex, team: t.colorIndex })));
check("turn order interleaves teammates", turns.every((p) => p.seat % 2 === p.team), JSON.stringify(turns));

// --- switching games -------------------------------------------------------
check("guest cannot switch the game", !(await call(guest, "room:configure", { gameId: "uno" })).ok);
check("host switches to Uno", (await call(host, "room:configure", { gameId: "uno" })).ok);
await sleep(60);
check("Uno explodes the teams into one player each", JSON.stringify(latest().teams.map((t) => t.members.length)) === "[1,1,1,1]", JSON.stringify(roster(latest())));
check("Uno reports no Sequence summary", latest().gameSummary === null);
check("Uno refuses two players on one team", !(await call(guest, "room:assign", { playerId: guestId, teamId: latest().teams[0].id })).ok);
check("host switches back to Sequence", (await call(host, "room:configure", { gameId: "sequence" })).ok);
await sleep(60);
check("Sequence re-packs the four solo players into 2v2", JSON.stringify(latest().teams.map((t) => t.members.length)) === "[2,2]", JSON.stringify(roster(latest())));

// --- reconnect -------------------------------------------------------------
const { playerId, token } = joined.value;
const teamBefore = latest().teams.find((t) => t.members.some((m) => m.id === playerId))?.id ?? null;
guest.disconnect();
await sleep(150);
const rejoin = connect();
const rejoinStates = [];
rejoin.on("room:state", (v) => rejoinStates.push(v));
const back = await call(rejoin, "room:join", { code, name: "Ada", playerId, token });
check("guest reclaims their identity with the stored token", back.ok, back.error);
const teamAfter = back.value.room.teams.find((t) => t.members.some((m) => m.id === playerId))?.id ?? null;
check("guest kept their team through the reconnect", teamAfter !== null && teamAfter === teamBefore, `${teamBefore} -> ${teamAfter}`);
check("a forged token is rejected", !(await call(connect(), "room:join", { code, name: "Ada", playerId, token: "wrong" })).ok);

// --- leave -----------------------------------------------------------------
check("host leaves the room", (await call(host, "room:leave")).ok);
await sleep(150);
const after = await (await fetch(`${URL}/api/rooms/${code}`)).json();
check("room survives with its remaining members", after.members >= 1, JSON.stringify(after));
check("host role transferred to a player on a team", rejoinStates.at(-1)?.hostId && rejoinStates.at(-1)?.hostId !== created.value.playerId, JSON.stringify({ hostId: rejoinStates.at(-1)?.hostId }));

// --- bad input -------------------------------------------------------------
check("joining a nonexistent room fails", !(await call(connect(), "room:join", { code: "QQQQQ", name: "Nobody" })).ok);
check("a nameless create fails", !(await call(connect(), "room:create", { name: "  ", gameId: "sequence" })).ok);
check("an unknown game fails", !(await call(connect(), "room:create", { name: "X", gameId: "chess" })).ok);
check("an empty payload fails", !(await call(connect(), "room:create", {})).ok);

for (const s of sockets) s.disconnect();
console.log(failures === 0 ? "\nALL SMOKE CHECKS PASSED" : `\n${failures} SMOKE CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
