import { getSetting } from "@/server/settings/store";

/**
 * The wake word ("Hey Veda"). The listener service (services/listener) holds
 * the microphone and transcribes speech on this PC; this module decides which
 * phrases wake the assistant and whether the listener may listen at all.
 */

/** A wake phrase is one of these followed by the assistant's name. The bare name never wakes it. */
export const WAKE_GREETINGS = ["hey", "hi", "ok", "okay", "hello"] as const;

/** How a transcript and a phrase are compared: lower-case words, no punctuation. The listener applies the same rule. */
export function normalizeSpoken(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Every phrase that wakes the assistant: each greeting with the name and with
 * each accepted spelling, longest first. A name with nothing speakable in it
 * yields no phrases, so a greeting alone can never be a wake phrase.
 */
export function buildWakePhrases(name: string, spellings: string[]): string[] {
  const names = [...new Set([name, ...spellings].map(normalizeSpoken).filter(Boolean))];
  const phrases = names.flatMap((spoken) => WAKE_GREETINGS.map((greeting) => `${greeting} ${spoken}`));
  return phrases.sort((a, b) => b.length - a.length);
}

export interface WakeConfig {
  /** The owner switched the wake word on. */
  enabled: boolean;
  /** Switched on, but the microphone must stay released for now. */
  muted: boolean;
  phrases: string[];
}

/** What the listener must obey right now. Settings that can't be read mean "off": it never listens on a guess. */
export function wakeConfig(read: typeof getSetting = getSetting): WakeConfig {
  try {
    return {
      enabled: read("voice.wakeWordEnabled"),
      muted: read("voice.wakeWordMuted"),
      phrases: buildWakePhrases(read("persona.name"), read("voice.wakeWordSpellings")),
    };
  } catch {
    return { enabled: false, muted: false, phrases: [] };
  }
}
