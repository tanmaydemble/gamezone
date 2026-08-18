
# Online Sequence (+ future Catan/Uno) — Project Spec

## Vision

A website to play the board game **Sequence** online with friends in real time.
Voice/video is **not** part of this build — handled externally via WhatsApp calls.
Future phases will add **Catan**, **Uno**, and other games to the same platform, so the
architecture should support multiple games from the start, not just Sequence.

---

## Architecture Principles

- **Server-authoritative game state.** The server is the only source of truth for the
  board, whose turn it is, the deck, and every player's real hand. Clients never decide
  what's legal — they send an intended move, the server validates and applies it, then
  broadcasts the new state.
- **Per-client masked view.** Each client only receives its own hand in full. Other
  players' hands are represented only as counts (e.g. "Player 2: 5 cards"), never actual
  cards.
- **Game-agnostic shell + pluggable game modules.** Build a shared "shell" now so Catan/Uno
  slot in later without a rewrite:
  - Lobby/room system (create room, invite link, join, seats, spectators) — game-agnostic.
  - A common **game interface** every game module implements, e.g.:
    - `createGame(players, config)`
    - `getStateFor(playerId)` — returns masked state
    - `applyMove(playerId, move)` — validates + applies
    - `checkWin(state)`
  - The lobby/chat/room layer never needs to know which game is mounted.
- **Pure, testable core logic.** Move validation and win-detection should be written as
  pure functions with no I/O (no sockets/db inside them) so they can be unit tested on
  fixture board states independent of the networking layer. This is the highest-value
  place to get correctness right before wiring up real-time sync.

## Suggested Stack (not mandatory, just a reasonable default)

- Frontend: React/Next.js
- Real-time sync: Socket.io or Colyseus (WebSockets)
- Game logic: TypeScript, shared types between client and server
- DB (optional, for accounts/history): Postgres
- Scaling aid (optional): Redis, only if needed later
- Voice/video: none — handled externally via WhatsApp

## Suggested Phased Build Order

1. Lobby/room system with no game yet — create room, invite link, join, see other
   players, basic chat.
2. Sequence game logic + board UI, fully server-authoritative.
3. Abstract the game interface once Sequence works, then add a second game (Uno/Catan).
4. Polish: accounts, reconnect handling, spectators, game history.

---

## Sequence — Game Rules & Data Model

### Board

- 10x10 grid. Most cells map to a **specific playing card**, and most cards appear
  **twice** on the board (two decks are used in total). The board layout is fixed —
  generate it once as a constant lookup: `cell → cardId`.
- The **4 corners are free/wild spaces** for every team.

### Deck & Cards

- 2 standard decks (104 cards). Jacks are not placed on the board but ARE playable cards:
  - **Two-eyed jacks** (Diamonds, Clubs): wild — place a chip on any open cell.
  - **One-eyed jacks** (Hearts, Spades): remove any opponent chip, **except** a chip that
    is already part of a completed sequence (illegal to remove those).
- A card is "dead" (unplayable, must be discarded/exchanged) if **both** board cells for
  that card already have chips on them.

### Players & Teams — must be configurable, not hardcoded

- Support: 2 individual players, 2 teams of 2–3, 3 individual players/teams, etc.
- Data model:
  - `players`: `{ id, name, seatIndex }[]`
  - `teams`: `{ teamId, playerIds[] }[]` — 1, 2, or 3 teams
  - Turn order simply cycles through seats; team membership matters for win-checking
    and chip color, not for turn order.
  - Chip colors are assigned **per team**, not per player.
- **Hand size** depends on both total player count and number of teams. This is NOT a
  clean formula — implement it as an explicit lookup table
  `(totalPlayers, numTeams) → handSize`, and pull the official reference numbers when
  building this (don't guess/hardcode without checking).
- **Win condition (sequences needed) is also config-driven**, since it varies by
  player/team count (e.g. 2-team classic = 2 sequences; more teams = fewer sequences
  each, per the official variant chosen). Decide and store this per game config, not
  as a hardcoded constant.

### Turn Structure

1. Player plays a card from hand.
2. Corresponding board action: place a chip / remove an opponent chip (one-eyed jack) /
   or discard if the card is dead.
3. Player draws back up to their hand size.

### Win Condition — Official Rules (chosen: sequences CAN share a chip)

- A completed sequence = 5 chips in a row (horizontal, vertical, or diagonal).
- **Chosen ruling: sequences may share a single chip** between two different sequences
  (official variant), rather than requiring all 5 chips per sequence to be exclusive.
- Implementation implication (important, bug-prone area):
  - Do **not** model completed sequences as "claimed cells" that can't be reused.
    Instead track completed sequences as a list: `{ teamId, cells[] }[]`, since a single
    cell can legitimately appear in more than one sequence's cell list.
  - On every chip placement, scan in all 4 directions (horizontal, vertical, both
    diagonals) from that cell for runs of 5+ matching-team chips (corners are wild for
    any team).
  - The sharing rule specifically means: one chip can be part of two sequences that run
    in **different directions** through it (a genuine intersection). It does **not**
    mean a run of 6+ in a straight line counts as two overlapping sequences — that's
    still just one sequence.
  - One-eyed jacks: a chip can't be removed if it's part of **any** completed sequence,
    even if that sequence isn't the only one touching that chip.
- **Recommendation:** before trusting the win-check logic, write test fixture board
  states covering: a shared corner/intersection chip, and a false-positive case (a long
  straight run that should count once, not twice).

---

## Multiplayer Networking Model (recap)

- Client → server: `{ playerId, cardPlayed, targetCell }` (or similar move payload).
- Server validates: is it this player's turn, do they actually hold that card, is the
  action legal for that card/cell (place / remove / dead-card discard).
- Server applies the move, updates authoritative state, re-runs win-check.
- Server broadcasts updated (per-client masked) state to the room.

---

## Explicitly Out of Scope (for now)

- Voice/video calling — using WhatsApp instead.
- Discord integration — considered, but decided against building on/for Discord as the
  foundation; could revisit later as an optional secondary integration (Discord
  "Activities") if the friend group is Discord-heavy, but it's a separate SDK
  (Discord Embedded App SDK) and not part of the core plan.

## Open Items to Resolve Before/While Coding

- Pull the **official hand-size table** by `(totalPlayers, numTeams)`.
- Confirm exact **sequences-needed-to-win** per team-count variant you want to support.
- Decide initial player/team configs to support at launch (can start narrower than
  "fully configurable" and expand later, as long as the data model doesn't assume
  fixed 2-team play).
