# GameZone

Play **Sequence** online with friends, in the browser, on a phone or a laptop. Voice is
deliberately out of scope — that happens on WhatsApp. Catan and Uno are meant to slot into
the same shell later, which is why the room/lobby/chat layer never names a concrete game.
Spec and rules decisions live in [starter.md](starter.md).

```bash
npm install
npm run dev          # server on :4000, client on :3000 — just this machine
npm run dev:lan      # prints a http://192.168.x.x:3000 link for the same wifi
npm test             # 95 unit tests: roster rules, board layout, game rules
node packages/server/scripts/game-smoke.mjs   # plays a full game to a win, then a rematch
```

`dev:lan` exists because the browser talks to the socket server directly, so
`localhost` would mean "my own device" on every guest's phone. For friends who aren't on
your wifi, [render.yaml](render.yaml) deploys the server to Render; the client goes to
Vercel with **Root Directory** set to `packages/client`. Each side needs the other's URL,
so: deploy the server, give Vercel `NEXT_PUBLIC_SERVER_URL` *before* its first build (the
value is inlined at build time), then set `CLIENT_ORIGIN` on Render to the Vercel URL. Note
that Render's free plan sleeps after ~15 minutes, so whoever opens the room first waits
about a minute, and that rooms live in memory — a redeploy ends any game in progress.

The server is the only source of truth. Clients emit *intents* (`game:move`) and never
apply anything optimistically, so a rejected move can't desync the table. Every socket gets
its own masked snapshot from
[`getStateFor`](packages/server/src/games/sequence/index.ts) — your hand is in yours and
nobody else's, and other players appear only as card counts. The rules themselves are pure
functions over a state value ([rules.ts](packages/server/src/games/sequence/rules.ts)),
which is why they can be tested on fixture boards with no sockets involved, and the printed
10x10 board is a constant whose tests assert the invariants a mistyped cell would break:
free corners only, every non-jack card exactly twice, no jack printed anywhere.

Three rulings worth knowing, since they're the bug-prone ones: sequences **may share a
chip**, so a genuine intersection counts twice while a straight run of 6–8 counts only once
(you need nine in a line before it counts twice); the dead-card exchange does **not** end
your turn, you still have to play; and a seat is never vacated mid-game — dropping,
reloading or leaving holds your hand and your turn, because otherwise the table deadlocks
waiting on a turn nobody owns. The host can end the game or start a rematch.

Adding the next game means implementing `GameModule` (`createGame` / `getStateFor` /
`applyMove` / `checkWin`), one `registerGame` line in
[packages/server/src/index.ts](packages/server/src/index.ts), and a board component.
Nothing in the room, chat, roster or socket layer should need to change — if it does,
that's the abstraction leaking, and better fixed there than worked around.
