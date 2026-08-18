import { notFound } from "next/navigation";
import { normalizeRoomCode } from "@gamezone/shared";
import RoomClient from "./RoomClient";

export default async function RoomPage({ params }: { params: Promise<{ code: string }> }) {
  const { code: raw } = await params;
  const code = normalizeRoomCode(raw);
  if (!code) notFound();
  return <RoomClient code={code} />;
}
