import { NextResponse } from "next/server";
import { requireLocal } from "@/server/access/guard";
import { logger } from "@/server/logging/logger";
import { isLocalOriginRequest } from "@/server/voice/handy";
import { handleHeard } from "@/server/voice/heard";

const MAX_TEXT_LENGTH = 2_000;

/**
 * One request the wake word listener heard on this PC. Veda runs it and
 * answers aloud through the PC's speakers; the response returns once it has
 * finished speaking, which is how the listener knows it may listen again.
 * Only this PC may call it: never the phone, never another site's page.
 */
export async function POST(request: Request) {
  const denied = requireLocal(request);
  if (denied) return denied;
  if (!isLocalOriginRequest(request.headers)) {
    return NextResponse.json({ error: "This can only be used from the PC itself." }, { status: 403 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Request body must be a JSON object." }, { status: 400 });
  }

  const { text } = body as { text?: unknown };
  if (typeof text !== "string" || text.trim() === "") {
    return NextResponse.json({ error: "`text` is required and must be non-empty text." }, { status: 400 });
  }
  if (text.trim().length > MAX_TEXT_LENGTH) {
    return NextResponse.json({ error: "A request can be at most 2,000 characters." }, { status: 400 });
  }

  try {
    return NextResponse.json({ outcome: await handleHeard(text.trim()) });
  } catch (err) {
    logger.error("api.voice.heard", { error: String(err) });
    return NextResponse.json({ outcome: "error" });
  }
}
