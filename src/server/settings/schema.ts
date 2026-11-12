/**
 * The registry of settings the dashboard can store. Every key has a default
 * and a `parse` that throws on invalid input, so nothing arbitrary can reach
 * the database. Add new keys here; no migration is needed because absent keys
 * fall back to their default.
 */

import { BRAND } from "@/lib/brand";

export interface SettingsShape {
  "persona.name": string;
  "persona.ownerName": string;
  "brain.enabled": boolean;
  "brain.model": string;
  "remote.enabled": boolean;
  "remote.allowedLogins": string[];
  "remote.tailnetHost": string;
  "voice.provider": VoiceProvider;
  "voice.voicestudioVoice": string;
  "voice.kokoroVoice": string;
  "voice.autoSendDictation": boolean;
  "voice.replyDevice": ReplyDevice;
  "voice.wakeWordEnabled": boolean;
  "voice.wakeWordMuted": boolean;
  "voice.wakeWordSpellings": string[];
}

export const VOICE_PROVIDERS = ["auto", "kokoro", "voicestudio", "elevenlabs", "browser"] as const;
export type VoiceProvider = (typeof VOICE_PROVIDERS)[number];

export const REPLY_DEVICES = ["this-device", "pc"] as const;
export type ReplyDevice = (typeof REPLY_DEVICES)[number];

export type SettingKey = keyof SettingsShape;

interface SettingDef<T> {
  /** May be a getter, for defaults that follow an environment variable. */
  readonly default: T;
  /** Returns the cleaned value, or throws an Error describing what's wrong. */
  parse(value: unknown): T;
}

const MAX_LOGINS = 5;
const MAX_LOGIN_LENGTH = 200;
const DNS_NAME = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

function parseBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw new Error("Expected true or false.");
  return value;
}

function parseLogins(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("Expected a list of logins.");
  const cleaned: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") throw new Error("Each login must be text.");
    const login = item.trim().toLowerCase();
    if (!login || /\s/.test(login)) throw new Error("A login can't be empty or contain spaces.");
    if (login.length > MAX_LOGIN_LENGTH) throw new Error("A login is too long.");
    if (!cleaned.includes(login)) cleaned.push(login);
  }
  if (cleaned.length > MAX_LOGINS) throw new Error(`At most ${MAX_LOGINS} logins are allowed.`);
  return cleaned;
}

function parseTailnetHost(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected text.");
  const host = value.trim().toLowerCase();
  if (host === "") return "";
  if (host.length > 253 || !DNS_NAME.test(host)) throw new Error("Expected a DNS name like pc.tail1234.ts.net.");
  return host;
}

function parseOneOf<T extends string>(allowed: readonly T[]) {
  return (value: unknown): T => {
    if (typeof value !== "string" || !allowed.includes(value as T)) {
      throw new Error(`Expected one of: ${allowed.join(", ")}.`);
    }
    return value as T;
  };
}

/** What the assistant or its owner is called: shown on screen, spoken aloud and sent to Spotify as a device name. */
const PERSON_NAME = /^[\p{L}\p{N}][\p{L}\p{N} .'-]{0,23}$/u;
const FALLBACK_OWNER = "Raj";

function parsePersonName(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected text.");
  const name = value.trim();
  if (!PERSON_NAME.test(name)) throw new Error("A name is 1 to 24 letters, digits, spaces or . ' - characters.");
  return name;
}

/** `JARVIS_OWNER_NAME` from the environment when it is usable, else "Raj". */
function envOwnerName(): string {
  const configured = process.env.JARVIS_OWNER_NAME?.trim() ?? "";
  return PERSON_NAME.test(configured) ? configured : FALLBACK_OWNER;
}

/** An Ollama model name such as phi4-mini, gemma4:latest or hf.co/user/model. It goes into a JSON body, never a shell. */
const MODEL_NAME = /^[a-z0-9][a-z0-9._:/-]{0,63}$/;
const DEFAULT_BRAIN_MODEL = "phi4-mini";

function parseModelName(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected text.");
  const model = value.trim();
  if (!MODEL_NAME.test(model)) throw new Error("A model name looks like phi4-mini or gemma4:latest.");
  return model;
}

/** A Voice Studio profile id, profile name or preset. Letters, digits, spaces and . _ : - only. */
const VOICE_NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._:-]{0,63}$/u;
const FALLBACK_VOICE = "alloy";

function parseVoiceName(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected text.");
  const voice = value.trim();
  if (!VOICE_NAME.test(voice)) {
    throw new Error("A voice is 1 to 64 letters, digits, spaces or . _ : - characters.");
  }
  return voice;
}

/** A Kokoro voice id: a built-in such as af_heart, or the file name of a custom voice. No dots or slashes, ever. */
const KOKORO_VOICE = /^[a-z][a-z0-9_-]{1,31}$/;
const MALE_BUILT_IN = /^[a-z]m_/;
const DEFAULT_KOKORO_VOICE = "af_heart";

function parseKokoroVoice(value: unknown): string {
  if (typeof value !== "string") throw new Error("Expected text.");
  const voice = value.trim().toLowerCase();
  if (!KOKORO_VOICE.test(voice)) throw new Error("A Kokoro voice looks like af_heart, bf_emma or a custom voice name.");
  // Veda is female-only: built-in male voices (second letter "m", as in am_adam) are refused.
  if (MALE_BUILT_IN.test(voice)) throw new Error("Only female voices are available.");
  return voice;
}

/** Other ways speech-to-text spells the assistant's name. Plain lower-case words only: they are matched against transcripts. */
const WAKE_SPELLING = /^[a-z][a-z ]{0,31}$/;
const MAX_WAKE_SPELLINGS = 12;
const DEFAULT_WAKE_SPELLINGS: readonly string[] = ["vida", "vayda", "veeda", "vader"];

function parseWakeSpellings(value: unknown): string[] {
  if (!Array.isArray(value)) throw new Error("Expected a list of spellings.");
  const cleaned: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") throw new Error("Each spelling must be text.");
    const spelling = item.trim().toLowerCase().replace(/\s+/g, " ");
    if (!WAKE_SPELLING.test(spelling)) throw new Error("A spelling is 1 to 32 letters and spaces.");
    if (!cleaned.includes(spelling)) cleaned.push(spelling);
  }
  if (cleaned.length > MAX_WAKE_SPELLINGS) throw new Error(`At most ${MAX_WAKE_SPELLINGS} spellings are allowed.`);
  return cleaned;
}

/** `VOICESTUDIO_VOICE` from the environment when it is usable, else "alloy". */
function envVoice(): string {
  const configured = process.env.VOICESTUDIO_VOICE?.trim() ?? "";
  return VOICE_NAME.test(configured) ? configured : FALLBACK_VOICE;
}

export const SETTING_DEFS: { [K in SettingKey]: SettingDef<SettingsShape[K]> } = {
  "persona.name": { default: BRAND, parse: parsePersonName },
  "persona.ownerName": {
    get default() {
      return envOwnerName();
    },
    parse: parsePersonName,
  },
  "brain.enabled": { default: true, parse: parseBoolean },
  "brain.model": { default: DEFAULT_BRAIN_MODEL, parse: parseModelName },
  "remote.enabled": { default: false, parse: parseBoolean },
  "remote.allowedLogins": { default: [], parse: parseLogins },
  "remote.tailnetHost": { default: "", parse: parseTailnetHost },
  "voice.provider": { default: "auto", parse: parseOneOf(VOICE_PROVIDERS) },
  "voice.voicestudioVoice": {
    get default() {
      return envVoice();
    },
    parse: parseVoiceName,
  },
  "voice.kokoroVoice": { default: DEFAULT_KOKORO_VOICE, parse: parseKokoroVoice },
  "voice.autoSendDictation": { default: false, parse: parseBoolean },
  "voice.replyDevice": { default: "this-device", parse: parseOneOf(REPLY_DEVICES) },
  "voice.wakeWordEnabled": { default: false, parse: parseBoolean },
  "voice.wakeWordMuted": { default: false, parse: parseBoolean },
  "voice.wakeWordSpellings": {
    get default() {
      return [...DEFAULT_WAKE_SPELLINGS];
    },
    parse: parseWakeSpellings,
  },
};

/** Every setting at its default, for when the database can't be read. */
export function defaultSettings(): SettingsShape {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(SETTING_DEFS) as SettingKey[]) out[key] = SETTING_DEFS[key].default;
  return out as unknown as SettingsShape;
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.prototype.hasOwnProperty.call(SETTING_DEFS, key);
}
