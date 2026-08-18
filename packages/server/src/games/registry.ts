/**
 * Game module registry. The shell resolves games through this map only, so the
 * lobby never imports Sequence/Uno/Catan directly.
 *
 * `GAME_CATALOG` advertises what the lobby can offer; an unregistered game simply
 * can't be started (the host sees a clear reason instead of a broken table).
 * Registration happens in `src/index.ts`, the composition root — that is the only
 * file in the server that names a concrete game.
 */
import type { GameModule } from "@gamezone/shared";

const modules = new Map<string, GameModule>();

export function registerGame(module: GameModule): void {
  modules.set(module.meta.id, module);
}

export function getGameModule(gameId: string): GameModule | undefined {
  return modules.get(gameId);
}

export function isGameRegistered(gameId: string): boolean {
  return modules.has(gameId);
}
