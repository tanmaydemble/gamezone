"use client";

import { useState } from "react";
import { MAX_NAME_LENGTH } from "@gamezone/shared";

export default function NamePrompt({
  code,
  onSubmit,
}: {
  code: string;
  onSubmit: (name: string) => void;
}) {
  const [name, setName] = useState("");

  return (
    <div className="overlay">
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = name.trim();
          if (trimmed) onSubmit(trimmed);
        }}
      >
        <h2 style={{ margin: 0, fontSize: 18 }}>Join {code}</h2>
        <input autoFocus value={name} maxLength={MAX_NAME_LENGTH} placeholder="Your name" onChange={(e) => setName(e.target.value)} />
        <button className="primary" type="submit" disabled={!name.trim()}>
          Join
        </button>
      </form>
    </div>
  );
}
