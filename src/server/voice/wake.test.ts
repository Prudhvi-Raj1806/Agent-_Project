import { beforeEach, describe, expect, it } from "vitest";
import { resetDbForTests } from "@/server/db/client";
import { setSettings } from "@/server/settings/store";
import { buildWakePhrases, normalizeSpoken, wakeConfig, wakeListenerState, WAKE_GREETINGS } from "./wake";

const answering = (status: number, body: unknown) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("wakeListenerState", () => {
  it("reports the listener's own state", async () => {
    expect(await wakeListenerState(answering(200, { state: "listening" }))).toBe("listening");
    expect(await wakeListenerState(answering(200, { state: "no-mic" }))).toBe("no-mic");
  });

  it("asks the listener on this PC only", async () => {
    let asked = "";
    const spy = (async (url: string) => {
      asked = url;
      return new Response(JSON.stringify({ state: "off" }));
    }) as unknown as typeof fetch;
    await wakeListenerState(spy);
    expect(asked).toBe("http://127.0.0.1:8881/health");
  });

  it("is not-running when nothing answers", async () => {
    const refused = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    expect(await wakeListenerState(refused)).toBe("not-running");
  });

  it("is not-running on an error or an answer it does not understand", async () => {
    expect(await wakeListenerState(answering(500, { state: "listening" }))).toBe("not-running");
    expect(await wakeListenerState(answering(200, { state: "something-else" }))).toBe("not-running");
    expect(await wakeListenerState(answering(200, "nope"))).toBe("not-running");
  });
});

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
