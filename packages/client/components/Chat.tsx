"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_CHAT_LENGTH } from "@gamezone/shared";
import type { ChatMessage } from "@gamezone/shared";

export default function Chat({
  messages,
  youId,
  onSend,
  disabled,
}: {
  messages: ChatMessage[];
  youId: string;
  onSend: (body: string) => void;
  disabled: boolean;
}) {
  const [draft, setDraft] = useState("");
  const logRef = useRef<HTMLDivElement | null>(null);

  // Keep the newest message in view, the way any chat should behave.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages.length]);

  return (
    <section className="card chat">
      <div className="chat-log" ref={logRef}>
        {messages.map((message) =>
          message.kind === "system" ? (
            <div key={message.id} className="msg system">
              {message.body}
            </div>
          ) : (
            <div key={message.id} className="msg">
              <span className="msg-author" style={message.authorId === youId ? { color: "var(--accent)" } : undefined}>
                {message.authorName}
              </span>
              <span>{message.body}</span>
            </div>
          ),
        )}
      </div>

      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          const body = draft.trim();
          if (!body) return;
          onSend(body);
          setDraft("");
        }}
      >
        <input
          value={draft}
          maxLength={MAX_CHAT_LENGTH}
          placeholder={disabled ? "Reconnecting…" : "Message the room"}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button className="primary" type="submit" disabled={disabled || !draft.trim()}>
          Send
        </button>
      </form>
    </section>
  );
}
