// Live smoke test for a whole Sequence game over real sockets.
// Usage: npm run dev:server, then `node packages/server/scripts/game-smoke.mjs`.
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

let failures = 0;
const check = (label, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${extra ? " — " + extra : ""}`);
  if (!cond) failures++;
};
setTimeout(() => {
  console.log("TIMEOUT: game smoke test did not finish");
  process.exit(2);
}, 60000).unref?.();

// The printed board, mirrored here so the script can pick a legal cell to play.
const BOARD = [
  [null, "10S", "QS", "KS", "AS", "2D", "3D", "4D", "5D", null],
  ["9S", "10H", "9H", "8H", "7H", "6H", "5H", "4H", "3H", "6D"],
  ["8S", "QH", "7D", "8D", "9D", "10D", "QD", "KD", "2H", "7D"],
  ["7S", "KH", "6D", "2C", "AH", "KH", "QH", "AD", "2S", "8D"],
  ["6S", "AH", "5D", "3C", "4H", "3H", "10H", "AC", "3S", "9D"],
  ["5S", "2C", "4D", "4C", "5H", "2H", "9H", "KC", "4S", "10D"],
  ["4S", "3C", "3D", "5C", "6H", "7H", "8H", "QC", "5S", "QD"],
  ["3S", "4C", "2D", "6C", "7C", "8C", "9C", "10C", "6S", "KD"],
  ["2S", "5C", "AS", "KS", "QS", "10S", "9S", "8S", "7S", "AD"],
  [null, "6C", "7C", "8C", "9C", "10C", "QC", "KC", "AC", null],
];
const cellsFor = (card) => {
  const out = [];
  BOARD.forEach((row, r) => row.forEach((c, col) => c === card && out.push({ row: r, col })));
  return out;
};
const isJack = (card) => card.startsWith("J");
const twoEyed = (card) => card === "JD" || card === "JC";

/** The first legal move in a hand, given the board as this player sees it. */
function pickMove(gv) {
  for (const card of gv.hand) {
    if (twoEyed(card)) {
      for (let r = 0; r < 10; r++)
        for (let c = 0; c < 10; c++) {
          const corner = (r === 0 || r === 9) && (c === 0 || c === 9);
          if (!corner && gv.chips[r][c] === null) return { type: "play", card, cell: { row: r, col: c } };
        }
    } else if (!isJack(card)) {
      const open = cellsFor(card).find(({ row, col }) => gv.chips[row][col] === null);
      if (open) return { type: "play", card, cell: open };
    }
  }
  // Nothing but one-eyed jacks: lift any opponent chip that isn't locked.
  const locked = new Set(gv.completedSequences.flatMap((s) => s.cells.map((c) => `${c.row},${c.col}`)));
  const me = gv.players.find((p) => p.id === gv.youId);
  for (const card of gv.hand) {
    if (!isJack(card)) continue;
    for (let r = 0; r < 10; r++)
      for (let c = 0; c < 10; c++) {
        if (gv.chips[r][c] !== null && gv.chips[r][c] !== me.colorIndex && !locked.has(`${r},${c}`)) {
          return { type: "play", card, cell: { row: r, col: c } };
        }
      }
  }
  return null;
}

const seats = [];
async function seat(name, code) {
  const socket = connect();
  const state = { name, socket, view: null };
  socket.on("room:state", (view) => {
    state.view = view;
  });
  const res = code
    ? await call(socket, "room:join", { code, name })
    : await call(socket, "room:create", { name, gameId: "sequence" });
  if (!res.ok) throw new Error(`${name} could not sit down: ${res.error}`);
  state.view = res.value.room;
  state.id = res.value.playerId;
  seats.push(state);
  return state;
}

const host = await seat("Host");
const code = host.view.code;
console.log(`• room ${code}`);
const guest = await seat("Guest", code);
const watcher = connect();
let watcherView = null;
watcher.on("room:state", (view) => {
  watcherView = view;
});
await call(watcher, "room:join", { code, name: "Watcher", asSpectator: true });
await sleep(150);

check("two players, two teams", host.view.playerCount === 2 && host.view.teams.length === 2);
check("Sequence is startable", host.view.canStart === true, host.view.startBlockedReason ?? "");

const started = await call(host.socket, "room:start");
check("host starts the game", started.ok, started.error ?? "");
await sleep(200);

const hv = host.view.gameView;
const gv = guest.view.gameView;
check("both players get a game view", !!hv && !!gv);
check("seven cards each", hv.hand.length === 7 && gv.hand.length === 7, `${hv.hand.length}/${gv.hand.length}`);
check(
  "hands are masked — nobody sees another hand",
  JSON.stringify(hv.players.map((p) => p.handCount)) === "[7,7]" && !JSON.stringify(hv).includes(gv.hand[0] + '","' + gv.hand[1]),
);
check("deck is 104 minus the deal", hv.deckCount === 104 - 14, String(hv.deckCount));
check("host moves first", hv.turnPlayerId === host.id);

const offTurn = await call(guest.socket, "game:move", {
  move: { type: "play", card: gv.hand[0], cell: cellsFor(gv.hand[0])[0] ?? { row: 4, col: 4 } },
});
check("off-turn move is rejected", !offTurn.ok && offTurn.error === "It's not your turn.", offTurn.error ?? "");

const cheat = await call(host.socket, "game:move", {
  move: { type: "play", card: "JD", cell: { row: 0, col: 0 } },
});
check("a card you don't hold is rejected", !cheat.ok, cheat.error ?? "");

// Play the game out, alternating, until someone wins.
let moves = 0;
let winner = null;
while (moves < 400) {
  const turn = seats.find((s) => s.view.gameView?.turnPlayerId === s.id);
  if (!turn) break;
  const view = turn.view.gameView;
  if (view.winnerTeamId !== null) {
    winner = view.winnerTeamId;
    break;
  }
  // Clear any dead cards first, exactly as the UI offers to.
  if (view.deadCards.length > 0 && view.canExchange) {
    const swap = await call(turn.socket, "game:move", { move: { type: "discard", card: view.deadCards[0] } });
    if (!swap.ok) check("dead-card exchange", false, swap.error);
    await sleep(12);
    continue;
  }
  const move = pickMove(turn.view.gameView);
  if (!move) {
    check("someone always has a legal move", false, `${turn.name} was stuck`);
    break;
  }
  const res = await call(turn.socket, "game:move", { move });
  if (!res.ok) {
    check(`move ${moves} accepted`, false, res.error);
    break;
  }
  moves += 1;
  await sleep(12);
}

await sleep(150);
const final = host.view.gameView;
check("a team eventually wins", final.winnerTeamId !== null, `after ${moves} moves`);
check("the room is marked finished", host.view.status === "finished", host.view.status);
check(
  "the winner has the sequences to prove it",
  final.teams.find((t) => t.id === final.winnerTeamId).sequencesWon >= final.sequencesToWin,
);
check(
  "the spectator sees the board but is dealt nothing",
  watcherView.gameView.hand.length === 0 &&
    watcherView.gameView.players.length === 2 &&
    watcherView.gameView.chips.flat().some((chip) => chip !== null),
);

const guestReset = await call(guest.socket, "game:reset");
check("only the host can reset", !guestReset.ok, guestReset.error ?? "");
const reset = await call(host.socket, "game:reset");
check("host resets for a rematch", reset.ok, reset.error ?? "");
await sleep(150);
check("back in the lobby with the roster intact", host.view.status === "lobby" && host.view.playerCount === 2);
check("a rematch can start", host.view.canStart === true, host.view.startBlockedReason ?? "");

for (const s of sockets) s.disconnect();
console.log(failures === 0 ? "\nAll good." : `\n${failures} failure(s).`);
process.exit(failures === 0 ? 0 : 1);
