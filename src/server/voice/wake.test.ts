import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/server/db/client";
import { setSettings } from "@/server/settings/store";
import { buildWakePhrases, normalizeSpoken, wakeConfig, WAKE_GREETINGS } from "./wake";

describe("normalizeSpoken", () => {
  it("lower-cases, drops punctuation and collapses spaces", () => {
    expect(normalizeSpoken("  Hey, VEDA!  ")).toBe("hey veda");
    expect(normalizeSpoken("J.A.R.V.I.S.")).toBe("jarvis");
    expect(normalizeSpoken("ok   my\tfriend")).toBe("ok my friend");
  });
});

describe("buildWakePhrases", () => {
  it("pairs every greeting with the name and each spelling", () => {
    const phrases = buildWakePhrases("Veda", ["vida"]);
    expect(phrases).toEqual(expect.arrayContaining(["hey veda", "ok vida", "hello veda"]));
    expect(phrases).toHaveLength(WAKE_GREETINGS.length * 2);
  });

  it("keeps a name of several words", () => {
    expect(buildWakePhrases("My Friend", [])).toContain("okay my friend");
  });

  it("returns nothing when no name is usable", () => {
    expect(buildWakePhrases("!!!", ["  "])).toEqual([]);
  });

  it("collapses duplicate names", () => {
    expect(buildWakePhrases("Veda", ["veda", "VEDA"])).toHaveLength(WAKE_GREETINGS.length);
  });

  it("never returns a greeting alone, even when the name is a greeting word", () => {
    const phrases = buildWakePhrases("Hey", ["ok"]);
    expect(phrases.length).toBeGreaterThan(0);
    for (const phrase of phrases) expect(phrase.split(" ").length).toBeGreaterThan(1);
  });

  it("puts longer phrases first so the longest match wins", () => {
    const phrases = buildWakePhrases("Veda", ["veda two"]);
    expect(phrases.indexOf("hey veda two")).toBeLessThan(phrases.indexOf("hey veda"));
  });
});

describe("wakeConfig", () => {
  beforeEach(() => {
    resetDbForTests(":memory:");
  });

  it("is off, unmuted and built from the default name when nothing is stored", () => {
    const config = wakeConfig();
    expect(config.enabled).toBe(false);
    expect(config.muted).toBe(false);
    expect(config.phrases).toContain("hey veda");
    expect(config.phrases).toContain("hey vida");
  });

  it("follows the stored switch, mute, name and spellings", () => {
    setSettings({
      "voice.wakeWordEnabled": true,
      "voice.wakeWordMuted": true,
      "persona.name": "Nova",
      "voice.wakeWordSpellings": ["nova two"],
    });
    const config = wakeConfig();
    expect(config.enabled).toBe(true);
    expect(config.muted).toBe(true);
    expect(config.phrases).toContain("hey nova");
    expect(config.phrases).not.toContain("hey veda");
  });

  it("reads as off with no phrases when the settings cannot be read", () => {
    const broken = () => {
      throw new Error("database is locked");
    };
    expect(wakeConfig(broken as never)).toEqual({ enabled: false, muted: false, phrases: [] });
  });
});
