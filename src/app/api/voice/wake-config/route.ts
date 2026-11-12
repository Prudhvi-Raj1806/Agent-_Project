import { NextResponse } from "next/server";
import { requireLocal } from "@/server/access/guard";
import { wakeConfig } from "@/server/voice/wake";

export const dynamic = "force-dynamic";

/**
 * What the wake word listener on this PC must obey: whether it may hold the
 * microphone, and which phrases wake the assistant. Never served to the phone.
 */
export async function GET(request: Request) {
  const denied = requireLocal(request);
  if (denied) return denied;
  return NextResponse.json(wakeConfig());
}
