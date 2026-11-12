import type { WakeState } from "@/server/voice/wake";

/**
 * What the Home screen's "Wake word" chip says. The owner's switch and mute
 * come from settings and are shown at once; the listener's own state only
 * decides what a switched-on, unmuted wake word is doing.
 */
export function wakeChip(
  state: WakeState | undefined,
  enabled: boolean,
  muted: boolean,
): { value: string; ok: boolean } {
  if (!state) return { value: "…", ok: false };
  if (!enabled) return { value: "Off", ok: false };
  if (muted) return { value: "Mic muted", ok: false };
  switch (state) {
    case "listening":
    case "busy":
      return { value: "Listening", ok: true };
    case "no-mic":
      return { value: "No microphone", ok: false };
    case "not-running":
      return { value: "Not running", ok: false };
    default:
      return { value: "Starting", ok: false };
  }
}

/** The "Also accept" field: comma-separated spellings, blanks dropped. The server checks and cleans them. */
export function parseSpellings(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}
