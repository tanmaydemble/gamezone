export const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL ?? "http://localhost:4000";

/**
 * Chip colors are per team, never per player. The first three follow the
 * Sequence box: blue and green for two teams, red only once a third joins.
 */
const TEAM_COLORS: readonly { name: string; hex: string }[] = [
  { name: "Blue", hex: "#4c8dff" },
  { name: "Green", hex: "#3ecf8e" },
  { name: "Red", hex: "#ff6b5c" },
  { name: "Amber", hex: "#f6c445" },
  { name: "Violet", hex: "#a97bff" },
  { name: "Cyan", hex: "#35c7d4" },
  { name: "Pink", hex: "#ff7ab8" },
  { name: "Lime", hex: "#a3d94b" },
  { name: "Slate", hex: "#8b93a7" },
  { name: "Teal", hex: "#2fa8a0" },
];

export function teamColor(colorIndex: number | null): string {
  if (colorIndex === null) return "#5b6478";
  return TEAM_COLORS[colorIndex % TEAM_COLORS.length]?.hex ?? "#5b6478";
}
