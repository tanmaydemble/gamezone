"use client";

import type { Credentials } from "@gamezone/shared";

const NAME_KEY = "gamezone:name";
const identityKey = (code: string) => `gamezone:identity:${code}`;

/**
 * Credentials are kept per room so a refresh (or a browser crash mid-game)
 * reclaims the same seat instead of joining as a stranger.
 */
export function loadIdentity(code: string): Credentials | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(identityKey(code));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Credentials>;
    if (typeof parsed.playerId === "string" && typeof parsed.token === "string") {
      return { playerId: parsed.playerId, token: parsed.token };
    }
  } catch {
    // Corrupt entry: fall through and join as a new player.
  }
  return null;
}

export function saveIdentity(code: string, credentials: Credentials): void {
  try {
    window.localStorage.setItem(identityKey(code), JSON.stringify(credentials));
  } catch {
    /* private browsing / storage disabled — the session still works, just not reloads */
  }
}

export function clearIdentity(code: string): void {
  try {
    window.localStorage.removeItem(identityKey(code));
  } catch {
    /* ignore */
  }
}

export function loadName(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveName(name: string): void {
  try {
    window.localStorage.setItem(NAME_KEY, name);
  } catch {
    /* ignore */
  }
}
