import { randomUUID } from "node:crypto";
import type { ChatMessage, PlayerId } from "@gamezone/shared";

export function playerMessage(authorId: PlayerId, authorName: string, body: string): ChatMessage {
  return { id: randomUUID(), kind: "chat", authorId, authorName, body, at: Date.now() };
}

/** Join/leave/seat notices share the chat stream so the lobby reads as a timeline. */
export function systemMessage(body: string): ChatMessage {
  return { id: randomUUID(), kind: "system", authorId: null, authorName: "system", body, at: Date.now() };
}
